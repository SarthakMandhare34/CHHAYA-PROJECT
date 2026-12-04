"""Scene list and single-date NDVI/LST service with disk caching."""

from __future__ import annotations

import json
import logging
from pathlib import Path
from typing import Any, Literal

import ee

from app.pipeline.gee_client import (
    init_ee,
    mask_landsat_lst,
)


def _mask_s2_ndvi(img: ee.Image) -> ee.Image:
    scl = img.select("SCL")
    clear = (
        scl.neq(3)
        .And(scl.neq(8))
        .And(scl.neq(9))
        .And(scl.neq(10))
        .And(scl.neq(11))
    )
    ndvi = img.normalizedDifference(["B8", "B4"]).rename("NDVI")
    return img.addBands(ndvi).updateMask(clear)
from app.seasons import resolve_period_dates

logger = logging.getLogger(__name__)

_CACHE_DIR = Path(__file__).resolve().parents[2] / "data" / "local_cache"


def _read_cache(path: Path) -> dict[str, Any] | None:
    if path.exists():
        try:
            return json.loads(path.read_text(encoding="utf-8"))
        except Exception:
            return None
    return None


def _write_cache(path: Path, data: dict[str, Any]) -> None:
    try:
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps(data), encoding="utf-8")
    except Exception as exc:
        logger.warning("Failed to write scene cache %s: %s", path, exc)


def list_clear_scenes(
    lat: float,
    lng: float,
    radius_km: float,
    period: str,
    cache_key: str | None = None,
) -> dict[str, Any]:
    """Return clear Sentinel-2 and Landsat scenes for the focus area and period."""
    start, end = resolve_period_dates(period, lat=lat, lng=lng)
    ck = cache_key or f"{lat:.3f}_{lng:.3f}_{radius_km}"
    cache_path = _CACHE_DIR / f"{ck}_{period}_scenes_v2.json"
    cached = _read_cache(cache_path)
    if cached is not None:
        return cached

    init_ee()
    aoi = ee.Geometry.Point([lng, lat]).buffer(radius_km * 1000.0)

    items: list[dict[str, Any]] = []

    # Sentinel-2 scenes
    s2 = (
        ee.ImageCollection("COPERNICUS/S2_SR_HARMONIZED")
        .filterBounds(aoi)
        .filterDate(start, end)
        .filter(ee.Filter.lt("CLOUDY_PIXEL_PERCENTAGE", 80))
    )

    def _s2_info(img: ee.Image) -> ee.Feature:
        masked = _mask_s2_ndvi(img).select("NDVI")
        valid = masked.mask().reduceRegion(
            reducer=ee.Reducer.mean(),
            geometry=aoi,
            scale=60,
            maxPixels=1e7,
        )
        return ee.Feature(
            None,
            {
                "date": img.date().format("YYYY-MM-dd"),
                "satellite": "Sentinel-2",
                "layer": "ndvi",
                "scene_id": img.get("system:index"),
                "collection": "COPERNICUS/S2_SR_HARMONIZED",
                "clean_pixel_share": valid.get("NDVI"),
            },
        )

    try:
        s2_feats = s2.map(_s2_info).getInfo().get("features", [])
        seen_s2: set[str] = set()
        for f in s2_feats:
            p = f.get("properties", {})
            d = p.get("date")
            share = p.get("clean_pixel_share")
            if d and share is not None and share >= 0.15 and d not in seen_s2:
                seen_s2.add(d)
                items.append(
                    {
                        "date": d,
                        "satellite": "Sentinel-2",
                        "layer": "ndvi",
                        "scene_id": p.get("scene_id"),
                        "collection": p.get("collection") or "COPERNICUS/S2_SR_HARMONIZED",
                        "clean_pixel_share": round(float(share), 3),
                    }
                )
    except Exception as exc:
        logger.warning("Failed to list S2 scenes: %s", exc)

    # Landsat 8/9 scenes
    l89 = (
        ee.ImageCollection("LANDSAT/LC08/C02/T1_L2")
        .merge(ee.ImageCollection("LANDSAT/LC09/C02/T1_L2"))
        .filterBounds(aoi)
        .filterDate(start, end)
        .filter(ee.Filter.lt("CLOUD_COVER", 80))
    )

    def _ls_info(img: ee.Image) -> ee.Feature:
        masked = mask_landsat_lst(img).select("LST_C")
        valid = masked.mask().reduceRegion(
            reducer=ee.Reducer.mean(),
            geometry=aoi,
            scale=60,
            maxPixels=1e7,
        )
        return ee.Feature(
            None,
            {
                "date": img.date().format("YYYY-MM-dd"),
                "satellite": img.get("SPACECRAFT_ID"),
                "layer": "lst",
                "scene_id": img.get("system:index"),
                "clean_pixel_share": valid.get("LST_C"),
            },
        )

    try:
        ls_feats = l89.map(_ls_info).getInfo().get("features", [])
        seen_ls: set[str] = set()
        for f in ls_feats:
            p = f.get("properties", {})
            d = p.get("date")
            share = p.get("clean_pixel_share")
            if d and share is not None and share >= 0.15 and d not in seen_ls:
                seen_ls.add(d)
                sat_name = str(p.get("satellite") or "Landsat 8/9")
                col_id = "LANDSAT/LC09/C02/T1_L2" if "9" in sat_name else "LANDSAT/LC08/C02/T1_L2"
                items.append(
                    {
                        "date": d,
                        "satellite": sat_name,
                        "layer": "lst",
                        "scene_id": p.get("scene_id"),
                        "collection": col_id,
                        "clean_pixel_share": round(float(share), 3),
                    }
                )
    except Exception as exc:
        logger.warning("Failed to list Landsat scenes: %s", exc)

    items.sort(key=lambda x: (x["date"], x["layer"]), reverse=True)
    latest_ndvi = next((x["date"] for x in items if x["layer"] == "ndvi"), None)
    latest_lst = next((x["date"] for x in items if x["layer"] == "lst"), None)

    result = {
        "cache_key": ck,
        "period": period,
        "period_start": start,
        "period_end": end,
        "items": items,
        "latest_ndvi_date": latest_ndvi,
        "latest_lst_date": latest_lst,
    }
    _write_cache(cache_path, result)
    return result


def get_single_date_metrics(
    lat: float,
    lng: float,
    radius_km: float,
    date_str: str,
    layer: Literal["ndvi", "lst"],
    cache_key: str | None = None,
) -> dict[str, Any]:
    """Compute and cache single-date NDVI or LST metrics and EE tile URL."""
    ck = cache_key or f"{lat:.3f}_{lng:.3f}_{radius_km}"
    cache_path = _CACHE_DIR / f"{ck}_{layer}_{date_str}_v2.json"
    cached = _read_cache(cache_path)
    if cached is not None:
        return cached

    init_ee()
    aoi = ee.Geometry.Point([lng, lat]).buffer(radius_km * 1000.0)
    next_day = ee.Date(date_str).advance(1, "day")

    if layer == "ndvi":
        col = (
            ee.ImageCollection("COPERNICUS/S2_SR_HARMONIZED")
            .filterBounds(aoi)
            .filterDate(date_str, next_day)
            .map(_mask_s2_ndvi)
        )
        band = "NDVI"
        satellite = "Sentinel-2"
        vis_params = {"min": -0.1, "max": 0.7, "palette": ["#8b4513", "#d2b48c", "#f5f5dc", "#90ee90", "#228b22", "#006400"]}
    else:
        col = (
            ee.ImageCollection("LANDSAT/LC08/C02/T1_L2")
            .merge(ee.ImageCollection("LANDSAT/LC09/C02/T1_L2"))
            .filterBounds(aoi)
            .filterDate(date_str, next_day)
            .map(mask_landsat_lst)
        )
        band = "LST_C"
        satellite = "Landsat 8/9"
        vis_params = {"min": 18, "max": 48, "palette": ["#2b83ba", "#abdda4", "#ffffbf", "#fdae61", "#d7191c"]}

    if col.size().getInfo() == 0:
        return {
            "date": date_str,
            "layer": layer,
            "satellite": satellite,
            "mean": None,
            "min": None,
            "max": None,
            "p90": None,
            "clean_pixel_share": 0.0,
            "confidence": "unavailable",
            "tile_url": None,
            "error": {"code": "no_imagery", "message": f"No {satellite} imagery available for {date_str}."},
        }

    img = col.median().select(band).clip(aoi)
    stats = img.reduceRegion(
        reducer=ee.Reducer.mean().combine(ee.Reducer.minMax(), "", True).combine(ee.Reducer.percentile([90]), "", True),
        geometry=aoi,
        scale=30,
        maxPixels=1e7,
        tileScale=4,
    ).getInfo()
    clean_share = img.mask().reduceRegion(
        reducer=ee.Reducer.mean(),
        geometry=aoi,
        scale=30,
        maxPixels=1e7,
        tileScale=4,
    ).getInfo().get(band)

    mean_val = stats.get(f"{band}_mean")
    min_val = stats.get(f"{band}_min")
    max_val = stats.get(f"{band}_max")
    p90_val = stats.get(f"{band}_p90")
    share_f = round(float(clean_share or 0.0), 3)

    if mean_val is None or share_f < 0.05:
        conf = "unavailable"
    elif share_f >= 0.70:
        conf = "high"
    elif share_f >= 0.35:
        conf = "medium"
    else:
        conf = "estimated"

    tile_url = None
    if mean_val is not None:
        if min_val is not None and max_val is not None and max_val > min_val:
            vis_params["min"] = round(float(min_val), 2)
            vis_params["max"] = round(float(max_val), 2)
        map_id = img.getMapId(vis_params)
        tile_url = map_id["tile_fetcher"].url_format

    scene_ids: list[str] = []
    try:
        raw_ids = col.aggregate_array("system:index").getInfo() or []
        scene_ids = [str(s) for s in raw_ids if s][:6]
    except Exception:
        scene_ids = []

    collection_id = "COPERNICUS/S2_SR_HARMONIZED" if layer == "ndvi" else "LANDSAT/LC08_09/C02/T1_L2"

    result = {
        "date": date_str,
        "layer": layer,
        "satellite": satellite,
        "collection": collection_id,
        "scene_ids": scene_ids,
        "mean": round(float(mean_val), 3 if layer == "ndvi" else 1) if mean_val is not None else None,
        "min": round(float(min_val), 3 if layer == "ndvi" else 1) if min_val is not None else None,
        "max": round(float(max_val), 3 if layer == "ndvi" else 1) if max_val is not None else None,
        "p90": round(float(p90_val), 3 if layer == "ndvi" else 1) if p90_val is not None else None,
        "clean_pixel_share": share_f,
        "confidence": conf,
        "tile_url": tile_url,
    }
    _write_cache(cache_path, result)
    return result
