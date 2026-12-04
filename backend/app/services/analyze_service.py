import hashlib
import json
import os
import re
from typing import Any

import ee
from cachetools import TTLCache
from fastapi import HTTPException
from shapely.geometry import shape

from app.config import get_settings
from app.pipeline.gee_client import (
    build_landsat_lst_composite,
    build_modis_lst_composite,
    build_worldcover_tree_cover,
    build_worldpop_population,
    init_ee,
    with_retry,
)
from app.pipeline.layer_registry import resolve_period_dates
from app.pipeline.metrics import compute_plantation_plan
from app.services.ai_interpreter import GroqProvider
from app.services.gee_tiles import compute_s2_ndvi_image

_analyze_cache: TTLCache = TTLCache(maxsize=64, ttl=1800)


def _validate_geometry(geometry: dict[str, Any]) -> tuple[Any, float, str]:
    try:
        geom = shape(geometry)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Invalid GeoJSON geometry: {exc}")

    if not geom.is_valid:
        raise HTTPException(status_code=400, detail="Self-intersecting or invalid polygon. Please redraw.")

    # Approximate area in km2 using centroid latitude
    lat = geom.centroid.y
    m_per_deg_lat = 111_132.0
    m_per_deg_lon = 111_320.0 * max(0.1, abs(__import__("math").cos(__import__("math").radians(lat))))
    area_m2 = geom.area * m_per_deg_lat * m_per_deg_lon
    area_km2 = area_m2 / 1_000_000.0
    area_ha = area_km2 * 100.0

    if area_ha < 0.1:
        raise HTTPException(status_code=400, detail="Drawn shape is too small (minimum 0.1 ha).")
    if area_km2 > 100.0:
        raise HTTPException(status_code=400, detail="Drawn shape exceeds 100 km² limit. Please draw a smaller area.")

    aoi_hash = hashlib.sha256(json.dumps(geometry.get("coordinates", []), sort_keys=True).encode("utf-8")).hexdigest()[:16]
    return geom, round(area_ha, 2), aoi_hash


def _template_interpretation(measured: dict[str, Any]) -> dict[str, Any]:
    ndvi = measured["ndvi"]["mean"]
    lst = measured["lst"]["mean"]
    tree_pct = measured["tree_cover_pct"]
    trees = measured["planting_potential"]["trees_needed"]
    area_ha = measured["area_ha"]
    conf = measured["data_quality"]["confidence"]
    dates = measured["data_quality"]["image_dates"]

    status = "Healthy" if tree_pct >= 33 else ("Moderate green cover" if ndvi >= 0.25 else "Low green cover")
    return {
        "headline": f"{status} ({area_ha} ha)",
        "summary": (
            f"Across this {area_ha} ha area ({dates['start']} to {dates['end']}, {conf} confidence), "
            f"mean NDVI is {ndvi} and mean surface temperature is {lst}°C. "
            f"Estimated tree cover is {tree_pct}% against the 33% goal."
        ),
        "recommendations": [
            f"Plant approximately {trees:,} native shade trees across bare and sparse zones.",
            "Prioritise heat-exposed corridors and areas near schools or clinics.",
            "Verify soil, utilities, and land ownership on the ground before planting.",
        ],
        "caveats": [
            "Satellite estimates. Verify on the ground before planting decisions.",
            "Imagery reflects the latest available cloud-free composite, not real-time conditions.",
        ],
        "ai_generated": False,
    }


def _verify_numbers_in_text(text: str, measured: dict[str, Any]) -> bool:
    """Reject AI text if it invents numbers not present in measured JSON."""
    allowed = set(re.findall(r"\d+(?:\.\d+)?", json.dumps(measured)))
    allowed.update({"33", "0.4", "0.40", "20", "3"})
    found = re.findall(r"\d+(?:\.\d+)?", text)
    return all(num in allowed for num in found)


def analyze_drawn_area(
    geometry: dict[str, Any],
    period: str = "summer",
    compare_buffer_m: int = 500,
    language: str = "en",
) -> dict[str, Any]:
    settings = get_settings()
    _, area_ha, aoi_hash = _validate_geometry(geometry)
    cache_key = f"{aoi_hash}:{period}:{compare_buffer_m}:{language}"
    if cache_key in _analyze_cache:
        return _analyze_cache[cache_key]

    start_date, end_date = resolve_period_dates(period)
    init_ee()
    ee_geom = ee.Geometry(geometry)
    buf_geom = ee_geom.buffer(compare_buffer_m).difference(ee_geom)

    ndvi_img, s2_count, conf = compute_s2_ndvi_image(ee_geom.bounds(), start_date, end_date)
    ndvi_stats = with_retry(
        lambda: ndvi_img.reduceRegion(
            reducer=ee.Reducer.mean().combine(ee.Reducer.minMax(), sharedInputs=True).combine(ee.Reducer.stdDev(), sharedInputs=True),
            geometry=ee_geom,
            scale=10,
            maxPixels=1e7,
        ).getInfo()
    )

    if period == "monsoon":
        lst_img = build_modis_lst_composite(ee_geom.bounds(), start_date, end_date)
        lst_scale = 1000
        sat_lst = "MODIS"
    else:
        lst_img, _ = build_landsat_lst_composite(ee_geom.bounds(), start_date, end_date)
        lst_scale = 30
        sat_lst = "Landsat 8/9"

    lst_stats = with_retry(
        lambda: lst_img.reduceRegion(
            reducer=ee.Reducer.mean().combine(ee.Reducer.max(), sharedInputs=True),
            geometry=ee_geom,
            scale=lst_scale,
            maxPixels=1e7,
        ).getInfo()
    )
    buf_lst = with_retry(
        lambda: lst_img.reduceRegion(reducer=ee.Reducer.mean(), geometry=buf_geom, scale=lst_scale, maxPixels=1e7).getInfo()
    )
    tree_img = build_worldcover_tree_cover(ee_geom.bounds())
    tree_stats = with_retry(
        lambda: tree_img.reduceRegion(reducer=ee.Reducer.mean(), geometry=ee_geom, scale=10, maxPixels=1e7).getInfo()
    )
    pop_img = build_worldpop_population(ee_geom.bounds())
    pop_stats = with_retry(
        lambda: pop_img.reduceRegion(reducer=ee.Reducer.sum(), geometry=ee_geom, scale=100, maxPixels=1e7).getInfo()
    )

    ndvi_mean = round(float(ndvi_stats.get("NDVI_mean") or 0.0), 2)
    ndvi_min = round(float(ndvi_stats.get("NDVI_min") or 0.0), 2)
    ndvi_max = round(float(ndvi_stats.get("NDVI_max") or 0.0), 2)
    lst_mean = round(float(lst_stats.get("LST_C_mean") or 0.0), 1)
    lst_max = round(float(lst_stats.get("LST_C_max") or lst_mean), 1)
    buf_mean = round(float(buf_lst.get("LST_C") or lst_mean), 1)

    raw_tree = tree_stats.get("tree_cover_pct") if tree_stats else None
    tree_pct = round(float(raw_tree), 1) if raw_tree is not None else 0.0
    raw_pop = pop_stats.get("population") if pop_stats else None
    population_est = int(round(float(raw_pop))) if raw_pop is not None else None
    plantation_plan = compute_plantation_plan(ndvi_mean, tree_pct, area_ha / 100.0)

    measured = {
        "aoi_hash": aoi_hash,
        "area_ha": area_ha,
        "population": population_est,
        "ndvi": {"mean": ndvi_mean, "min": ndvi_min, "max": ndvi_max},
        "lst": {"mean": lst_mean, "max": lst_max, "buffer_mean": buf_mean, "diff_vs_buffer": round(lst_mean - buf_mean, 1)},
        "tree_cover_pct": tree_pct,
        "tree_goal_gap_pct": round(max(0.0, 33.0 - tree_pct), 1),
        "planting_potential": plantation_plan,
        "data_quality": {
            "satellites": ["Sentinel-2", sat_lst, "ESA WorldCover v200", "WorldPop 100m"],
            "image_dates": {"start": start_date, "end": end_date},
            "scene_count": s2_count,
            "confidence": conf,
            "label": "Latest available imagery",
        },
    }

    interpretation = GroqProvider().summarize(measured, language=language, period=period).model_dump()
    result = {"measured": measured, "interpretation": interpretation, "cached": False}
    _analyze_cache[cache_key] = {**result, "cached": True}
    return result
