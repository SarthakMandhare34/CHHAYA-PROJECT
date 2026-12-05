"""Stage 2, 3 & 4: Anomaly LST, refined confidence, H3 hotspots, correlation, and priority plantation zones.

Definitions:
- cloud_free_fraction: Share of pixels in the focus circle with at least one clean
  (cloud/shadow-free) observation during the period (obs_count >= 1).
- obs3_fraction: Share of pixels in the focus circle with at least 3 clean observations (obs_count >= 3).
- clean_obs_share: Mean clean observations divided by total observations in the period.
"""

from __future__ import annotations

import json
import logging
import math
import statistics
import threading
import time
import uuid
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Any

timing_logger = logging.getLogger("app.timing")

import ee

from app.pipeline.gee_client import (
    build_landsat_anomaly_lst,
    build_s2_ndvi_with_meta,
    build_worldpop_population,
    init_ee,
    mask_landsat_lst,
    with_retry,
)
from app.seasons import resolve_period_dates
from app.services.geo_focus import Focus, circle_polygon, ring_polygon

logger = logging.getLogger(__name__)

LOCAL_CACHE_DIR = Path(__file__).resolve().parents[2] / "data" / "local_cache"
LOCAL_JOBS_DIR = Path(__file__).resolve().parents[2] / "data" / "local_jobs"
_MEM_CACHE: dict[str, dict[str, Any]] = {}
_CACHE_LOCK = threading.Lock()
_INFLIGHT_LOCKS: dict[str, threading.Lock] = {}

HOTSPOT_LST_SD_MULTIPLIER = 1.0
PRIORITY_WEIGHTS = {
    "heat": 0.40,
    "ndvi_deficit": 0.30,
    "population_density": 0.20,
    "vulnerable_sites": 0.10,
}
PLANTING_ASSUMPTIONS = {
    "ndvi_plantable_max": 0.30,
    "ndvi_dense_exclude": 0.50,
    "min_patch_ha": 0.10,
    "canopy_per_tree_m2": 20.0,
    "target_ndvi": 0.40,
}


def _cache_file(cache_key: str, period: str) -> Path:
    safe_key = cache_key.replace("/", "_").replace(":", "_")
    safe_per = period.lower().replace("/", "_")
    return LOCAL_CACHE_DIR / f"{safe_key}_{safe_per}_stage4_v1.json"


def get_cached_stage2_stats(cache_key: str, period: str) -> dict[str, Any] | None:
    mkey = f"{cache_key}:{period.lower()}"
    with _CACHE_LOCK:
        hit = _MEM_CACHE.get(mkey)
        if hit is not None:
            return {**hit, "cached": True}

    path = _cache_file(cache_key, period)
    if path.exists():
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
            with _CACHE_LOCK:
                _MEM_CACHE[mkey] = data
            return {**data, "cached": True}
        except Exception:
            pass
    return None


def _save_stage2_cache(cache_key: str, period: str, data: dict[str, Any]) -> None:
    mkey = f"{cache_key}:{period.lower()}"
    with _CACHE_LOCK:
        _MEM_CACHE[mkey] = data
    try:
        LOCAL_CACHE_DIR.mkdir(parents=True, exist_ok=True)
        _cache_file(cache_key, period).write_text(json.dumps(data), encoding="utf-8")
    except Exception as exc:
        logger.debug("Failed to persist Stage 2-4 cache: %s", exc)


def _classify_confidence(scene_count: int, obs3_fraction: float, clean_obs_mean: float, cloud_free_fraction: float) -> str:
    if scene_count == 0:
        return "unavailable"
    if obs3_fraction >= 0.70:
        return "high"
    if clean_obs_mean >= 1.0 or cloud_free_fraction > 0.30:
        return "medium"
    return "estimated"


def _surroundings_note(ndvi_delta: float | None, lst_delta: float | None, ring_km: float) -> str:
    parts: list[str] = []
    if lst_delta is not None:
        if abs(lst_delta) < 0.2:
            parts.append("similar surface temperature to")
        elif lst_delta > 0:
            parts.append(f"{lst_delta:.1f} °C hotter than")
        else:
            parts.append(f"{abs(lst_delta):.1f} °C cooler than")
    if ndvi_delta is not None:
        if abs(ndvi_delta) < 0.01:
            parts.append("similar vegetation to")
        elif ndvi_delta > 0:
            parts.append(f"{ndvi_delta:.2f} greener than")
        else:
            parts.append(f"{abs(ndvi_delta):.2f} less green than")
    if not parts:
        return f"Insufficient clear imagery to compare against {ring_km:.0f} km surroundings."
    return f"Focus area is {' and '.join(parts)} its {ring_km:.0f} km surroundings."


def classify_hotspots_for_units(
    unit_list: list[dict[str, Any]],
    ring_lst: float | None = None,
    ring_km: float = 6.0,
    sd_multiplier: float = HOTSPOT_LST_SD_MULTIPLIER,
) -> tuple[list[dict[str, Any]], float | None]:
    """Apply Stage 3 hotspot rule, excluding water-dominated (>50%) and mangrove/wetland (>50%) cells."""
    valid = [
        u for u in unit_list
        if u.get("lst_celsius") is not None
        and u.get("mean_ndvi") is not None
        and not u.get("excluded_wet_water", False)
    ]
    if len(valid) < 2:
        for u in unit_list:
            u.setdefault("hotspot", False)
            u.setdefault("lst_delta_vs_ring", None)
            u.setdefault("reason", None)
        return unit_list, 0.0 if valid else None

    lst_vals = [float(u["lst_celsius"]) for u in valid]
    ndvi_vals = [float(u["mean_ndvi"]) for u in valid]
    lst_mean = statistics.mean(lst_vals)
    lst_sd = statistics.stdev(lst_vals) if len(lst_vals) > 1 else 0.0
    ndvi_median = statistics.median(ndvi_vals)
    threshold = lst_mean + sd_multiplier * lst_sd

    hotspot_count = 0
    for u in unit_list:
        if u.get("excluded_wet_water", False):
            u["hotspot"] = False
            u["lst_delta_vs_ring"] = None
            u["reason"] = None
            continue
        lst_v = u.get("lst_celsius")
        ndvi_v = u.get("mean_ndvi")
        if lst_v is not None and ndvi_v is not None:
            is_hot = (float(lst_v) >= threshold) and (float(ndvi_v) < ndvi_median)
            u["hotspot"] = is_hot
            if is_hot:
                hotspot_count += 1
            delta_local = float(lst_v) - lst_mean
            delta_ring = (float(lst_v) - ring_lst) if ring_lst is not None else None
            u["lst_delta_vs_ring"] = round(delta_ring, 1) if delta_ring is not None else None
            ring_part = f", {delta_ring:+.1f} °C vs {ring_km:.0f} km ring" if delta_ring is not None else ""
            u["reason"] = (
                f"Surface {float(lst_v):.1f} °C ({delta_local:+.1f} °C vs area mean{ring_part}) "
                f"with NDVI {float(ndvi_v):.2f} (median {ndvi_median:.2f})."
            )
        else:
            u["hotspot"] = False
            u["lst_delta_vs_ring"] = None
            u["reason"] = None

    hotspot_share = round(hotspot_count / len(valid), 3)
    return unit_list, hotspot_share


def _pearson_fit(xs: list[float], ys: list[float]) -> tuple[float | None, float | None, float | None, float | None]:
    if len(xs) < 3:
        return None, None, None, None
    mx = statistics.mean(xs)
    my = statistics.mean(ys)
    sxx = sum((x - mx) ** 2 for x in xs)
    syy = sum((y - my) ** 2 for y in ys)
    sxy = sum((x - mx) * (y - my) for x, y in zip(xs, ys))
    if sxx == 0 or syy == 0:
        return 0.0, 0.0, 0.0, round(my, 3)
    r = round(sxy / math.sqrt(sxx * syy), 3)
    r_sq = round(r * r, 3)
    slope = round(sxy / sxx, 3)
    intercept = round(my - slope * mx, 3)
    return r, r_sq, slope, intercept


def compute_local_correlation(unit_list: list[dict[str, Any]], pixel_stats: dict[str, Any] | None = None) -> dict[str, Any]:
    """Compute unit-level and pixel-level Pearson r, R-squared, and NDVI range."""
    pts = [
        {
            "id": u["id"],
            "name": u.get("name") or u["id"],
            "ndvi": float(u["mean_ndvi"]),
            "lst": float(u["lst_celsius"]),
            "hotspot": bool(u.get("hotspot", False)),
        }
        for u in unit_list
        if u.get("mean_ndvi") is not None
        and u.get("lst_celsius") is not None
        and not u.get("excluded_wet_water", False)
    ]
    n = len(pts)
    if n < 3:
        return {
            "points": pts,
            "r": None,
            "r_squared": None,
            "trend": None,
            "ndvi_range": None,
            "pixel_correlation": pixel_stats,
            "caption": "Not enough non-water H3 units with valid NDVI and LST readings.",
            "warning": f"Small sample ({n} units).",
        }

    xs = sorted(p["ndvi"] for p in pts)
    ys = [p["lst"] for p in pts]
    raw_xs = [p["ndvi"] for p in pts]
    r, r_sq, slope, intercept = _pearson_fit(raw_xs, ys)
    ndvi_range = {
        "min": round(xs[0], 3),
        "p5": round(xs[max(0, int(0.05 * (n - 1)))], 3),
        "p95": round(xs[min(n - 1, int(0.95 * (n - 1)))], 3),
        "max": round(xs[-1], 3),
    }

    warning = None
    if n < 10:
        warning = f"Small sample size ({n} units) — interpret correlation cautiously."
    elif r is not None and abs(r) < 0.25:
        warning = "Weak linear relationship between vegetation and surface temperature here."

    direction = "cooler" if (slope or 0) < 0 else "warmer"
    caption = (
        f"Unit fit: each +0.10 NDVI corresponds to ~{abs((slope or 0) * 0.1):.1f} °C {direction} LST "
        f"(r={r:.2f}, R²={r_sq:.2f}; NDVI range {ndvi_range['min']:.2f}–{ndvi_range['max']:.2f})."
    )
    return {
        "points": pts,
        "r": r,
        "r_squared": r_sq,
        "trend": {"slope": slope, "intercept": intercept, "x_min": xs[0], "x_max": xs[-1]} if slope is not None else None,
        "ndvi_range": ndvi_range,
        "pixel_correlation": pixel_stats,
        "caption": caption,
        "warning": warning,
    }


def score_priority_units(
    unit_list: list[dict[str, Any]],
    pixel_stats: dict[str, Any] | None = None,
    weights: dict[str, float] | None = None,
    assumptions: dict[str, float] | None = None,
) -> list[dict[str, Any]]:
    """Stage 4: Score plantable H3 units 0-100, compute trees_needed and empirical cooling estimate."""
    w = weights or PRIORITY_WEIGHTS
    a = assumptions or PLANTING_ASSUMPTIONS
    min_ha = a["min_patch_ha"]
    canopy_m2 = a["canopy_per_tree_m2"]
    target_ndvi = a["target_ndvi"]

    candidates = [
        u for u in unit_list
        if not u.get("excluded_wet_water", False)
        and (u.get("plantable_ha") or 0.0) >= min_ha
        and u.get("lst_celsius") is not None
        and u.get("mean_ndvi") is not None
    ]
    if not candidates:
        for u in unit_list:
            u["priority_score"] = None
            u["trees_needed"] = None
            u["expected_cooling_c"] = None
            u["cooling_note"] = "No suitable plantable land found in this unit."
        return []

    heats = [float(u["lst_celsius"]) for u in candidates]
    ndvis = [float(u["mean_ndvi"]) for u in candidates]
    pops = [float(u.get("population") or 0.0) for u in candidates]
    vulns = [float(u.get("vulnerable_sites") or 0.0) for u in candidates]

    def _norm(val: float, arr: list[float]) -> float:
        lo, hi = min(arr), max(arr)
        return (val - lo) / (hi - lo) if hi > lo else 0.5

    px_r2 = (pixel_stats or {}).get("r_squared")
    px_slope = (pixel_stats or {}).get("slope")
    px_n = (pixel_stats or {}).get("count") or 0
    can_estimate_cooling = px_r2 is not None and px_r2 >= 0.10 and px_n >= 30 and px_slope is not None and px_slope < 0

    ranked: list[dict[str, Any]] = []
    for u in candidates:
        h_n = _norm(float(u["lst_celsius"]), heats)
        v_def = 1.0 - _norm(float(u["mean_ndvi"]), ndvis)
        p_n = _norm(float(u.get("population") or 0.0), pops)
        s_n = _norm(float(u.get("vulnerable_sites") or 0.0), vulns)
        score = round(
            100.0 * (w["heat"] * h_n + w["ndvi_deficit"] * v_def + w["population_density"] * p_n + w["vulnerable_sites"] * s_n),
            1,
        )
        p_ha = float(u.get("plantable_ha") or 0.0)
        trees = max(1, int(round((p_ha * 10000.0) / canopy_m2)))

        ndvi_gap = max(0.0, target_ndvi - float(u["mean_ndvi"]))
        if can_estimate_cooling and ndvi_gap > 0:
            est = round(abs(float(px_slope)) * ndvi_gap, 2)
            cooling_note = f"Estimate: ~{est:.1f} °C cooling if NDVI reaches {target_ndvi:.2f} (empirical pixel R²={px_r2:.2f})."
        else:
            est = None
            cooling_note = "Not enough evidence for a reliable estimate here."

        u["priority_score"] = score
        u["trees_needed"] = trees
        u["expected_cooling_c"] = est
        u["cooling_note"] = cooling_note
        u["plantation_reasoning"] = (
            f"Priority {score:.0f}/100: {p_ha:.2f} ha plantable, LST {float(u['lst_celsius']):.1f} °C, "
            f"NDVI {float(u['mean_ndvi']):.2f}, ~{trees:,} trees."
        )
        ranked.append(u)

    ranked.sort(key=lambda x: float(x["priority_score"] or 0.0), reverse=True)
    for idx, item in enumerate(ranked, start=1):
        item["rank"] = idx
    return ranked


def _compute_stage2_from_gee(focus: Focus, period: str, units: dict[str, Any]) -> dict[str, Any]:
    start, end = resolve_period_dates(period, lat=focus.lat, lng=focus.lng)
    timings_ms: dict[str, float] = {}
    init_ee()

    disk_poly = circle_polygon(focus.lat, focus.lng, focus.radius_km)
    ring_poly = ring_polygon(focus.lat, focus.lng, focus.radius_km)
    outer_poly = circle_polygon(focus.lat, focus.lng, focus.radius_km * 2)

    disk_ee = ee.Geometry.Polygon(list(disk_poly.exterior.coords))
    ring_ee = ee.Geometry.Polygon(list(ring_poly.exterior.coords))
    outer_ee = ee.Geometry.Polygon(list(outer_poly.exterior.coords))

    # 1 & 2. Run water check, S2/Landsat composite metadata, and Open Buildings check in parallel
    t0 = time.perf_counter()
    wc_img = ee.ImageCollection("ESA/WorldCover/v200").first().select("Map")

    def _check_water():
        return with_retry(
            lambda: wc_img.eq(80).reduceRegion(ee.Reducer.mean(), disk_ee, scale=60, maxPixels=1e7).getInfo()
        ) or {}

    def _check_buildings():
        try:
            bldg_fc = ee.FeatureCollection("GOOGLE/Research/open-buildings/v3/polygons").filterBounds(disk_ee).limit(5)
            return int(with_retry(lambda: bldg_fc.size().getInfo()) or 0)
        except Exception:
            return 0

    with ThreadPoolExecutor(max_workers=4) as pool:
        f_water = pool.submit(_check_water)
        f_s2 = pool.submit(build_s2_ndvi_with_meta, outer_ee, start, end)
        f_lst = pool.submit(build_landsat_anomaly_lst, outer_ee, start, end)
        f_bldg = pool.submit(_check_buildings)

        water_raw = f_water.result()
        timings_ms["worldcover_water"] = round((time.perf_counter() - t0) * 1000, 1)
        water_frac = float(water_raw.get("Map") or 0.0)
        if water_frac > 0.80:
            return {
                "ndvi_mean": None,
                "lst_mean": None,
                "lst_level": None,
                "ndvi_min": None,
                "ndvi_max": None,
                "lst_min": None,
                "lst_p90": None,
                "lst_max": None,
                "tree_cover_pct": None,
                "bare_or_built_pct": None,
                "hotspot_share": None,
                "plantable_ha_total": 0.0,
                "building_footprints_available": False,
                "mask_confidence": "unavailable",
                "mask_notice": "Mostly water (>80% water cover).",
                "water_dominated": True,
                "water_fraction": round(water_frac, 3),
                "notice": "Mostly water (>80% water cover) — urban vegetation and surface heat statistics are not computed for water-dominated areas.",
                "vs_surroundings": {
                    "ring_radius_km": focus.radius_km * 2,
                    "ndvi_delta": None,
                    "lst_delta": None,
                    "note": "Mostly water (>80% of this circle is water).",
                },
                "unit_stats": {},
                "pixel_correlation": None,
                "satellites": [],
                "scene_count": 0,
                "clean_obs_mean": None,
                "cloud_free_fraction": None,
                "obs3_fraction": None,
                "clean_obs_share": None,
                "lst_confidence": "",
                "lst_clean_obs_mean": None,
                "lst_cloud_free_fraction": None,
                "lst_obs3_fraction": None,
                "lst_clean_obs_share": None,
                "image_dates": {"start": start, "end": end},
                "confidence": "",
                "data_source": "earth_engine",
                "timings_ms": timings_ms,
            }

        ndvi_img, s2_count, s2_latest = f_s2.result()
        lst_img, lst_raw_median, lst_count, lst_latest, lst_ref_level = f_lst.result()
        bldg_count = f_bldg.result()
    timings_ms["build_composites_parallel"] = round((time.perf_counter() - t0) * 1000, 1)

    s2_count = int(s2_count or 0)
    lst_count = int(lst_count or 0)
    total_scenes = s2_count + lst_count

    # Clean-observation count layers
    s2_all_col = ee.ImageCollection("COPERNICUS/S2_SR_HARMONIZED").filterBounds(disk_ee).filterDate(start, end)
    s2_clean_col = s2_all_col.filter(ee.Filter.lt("CLOUDY_PIXEL_PERCENTAGE", 75)).map(
        lambda img: img.select("B4").updateMask(
            img.select("SCL").neq(3).And(img.select("SCL").neq(8)).And(img.select("SCL").neq(9)).And(img.select("SCL").neq(10))
        )
    )
    s2_obs = s2_clean_col.count().unmask(0).rename("S2_OBS")
    s2_cf = s2_obs.gte(1).rename("S2_CF")
    s2_obs3 = s2_obs.gte(3).rename("S2_OBS3")

    l8 = ee.ImageCollection("LANDSAT/LC08/C02/T1_L2").filterBounds(disk_ee).filterDate(start, end).select(["ST_B10", "QA_PIXEL", "QA_RADSAT"])
    l9 = ee.ImageCollection("LANDSAT/LC09/C02/T1_L2").filterBounds(disk_ee).filterDate(start, end).select(["ST_B10", "QA_PIXEL", "QA_RADSAT"])
    lst_raw_col = l8.merge(l9)
    lst_obs = lst_raw_col.map(mask_landsat_lst).count().unmask(0).rename("LST_OBS")
    lst_cf = lst_obs.gte(1).rename("LST_CF")
    lst_obs3 = lst_obs.gte(3).rename("LST_OBS3")

    tree_mask = ndvi_img.gt(0.4).rename("TREE")
    bare_mask = ndvi_img.lt(0.15).rename("BARE")

    # Stage 4 Plantable mask: WorldCover bare/sparse (60) or grassland (30) & NDVI < 0.30; exclude water/built/wetland/mangrove/tree
    wc_water = wc_img.eq(80).rename("WC_WATER")
    wc_wetland = wc_img.eq(90).Or(wc_img.eq(95)).rename("WC_WET")
    plantable_raw = (wc_img.eq(60).Or(wc_img.eq(30))).And(ndvi_img.lt(PLANTING_ASSUMPTIONS["ndvi_plantable_max"])).rename("PLANTABLE")
    pop_img = build_worldpop_population(outer_ee).rename("POP")

    building_footprints_available = bldg_count > 0
    mask_confidence = "high" if building_footprints_available else "medium"
    mask_notice = (
        "Building footprints checked (Google Open Buildings v3)."
        if building_footprints_available
        else "Google Open Buildings coverage unavailable here; relying on ESA WorldCover built-up mask (mask confidence lowered)."
    )

    # 3, 4, 5. Run disk reduce, ring reduce, 2000-px sample, and H3 batched reduceRegions concurrently
    t2 = time.perf_counter()
    combined_disk = ee.Image.cat([
        ndvi_img, lst_img, lst_raw_median.rename("LST_RAW"), tree_mask, bare_mask,
        s2_obs, s2_cf, s2_obs3, lst_obs, lst_cf, lst_obs3,
    ])
    disk_reducer = ee.Reducer.mean().combine(ee.Reducer.percentile([2, 90, 98]), sharedInputs=True)

    features = units.get("features") or []
    ee_feats = [
        ee.Feature(ee.Geometry.Polygon(f["geometry"]["coordinates"]), {"unit_id": f["properties"]["id"]})
        for f in features
        if f.get("geometry", {}).get("type") == "Polygon"
    ]

    with ThreadPoolExecutor(max_workers=4) as pool:
        f_disk = pool.submit(
            lambda: with_retry(
                lambda: combined_disk.reduceRegion(disk_reducer, disk_ee, scale=30, tileScale=4, maxPixels=1e7).getInfo()
            ) or {}
        )
        f_ring = pool.submit(
            lambda: with_retry(
                lambda: ee.Image.cat([ndvi_img, lst_img]).reduceRegion(ee.Reducer.mean(), ring_ee, scale=60, tileScale=4, maxPixels=1e7).getInfo()
            ) or {}
        )
        f_px = pool.submit(
            lambda: with_retry(
                lambda: ee.Image.cat([ndvi_img, lst_img]).sample(region=disk_ee, scale=30, numPixels=2000, seed=42, geometries=False).getInfo()
            ) or {}
        )
        f_units = (
            pool.submit(
                lambda: with_retry(
                    lambda: ee.Image.cat([ndvi_img, lst_img, tree_mask, wc_water, wc_wetland, plantable_raw, pop_img])
                    .reduceRegions(collection=ee.FeatureCollection(ee_feats), reducer=ee.Reducer.mean(), scale=30, tileScale=4)
                    .getInfo()
                ) or {}
            )
            if ee_feats
            else None
        )

        disk_raw = f_disk.result()
        ring_raw = f_ring.result()
        px_sample = f_px.result()
        fc_res = f_units.result() if f_units is not None else {}

    timings_ms["parallel_reductions"] = round((time.perf_counter() - t2) * 1000, 1)

    px_xs, px_ys = [], []
    for f in px_sample.get("features", []):
        pr = f.get("properties", {})
        if pr.get("NDVI") is not None and pr.get("LST_C") is not None:
            px_xs.append(float(pr["NDVI"]))
            px_ys.append(float(pr["LST_C"]))
    pr_r, pr_r2, pr_slope, pr_int = _pearson_fit(px_xs, px_ys)
    pixel_correlation = {
        "count": len(px_xs),
        "r": pr_r,
        "r_squared": pr_r2,
        "slope": pr_slope,
        "intercept": pr_int,
    }

    c_ndvi = disk_raw.get("NDVI_mean")
    c_lst = disk_raw.get("LST_C_mean")
    r_ndvi = ring_raw.get("NDVI")
    r_lst = ring_raw.get("LST_C")

    ndvi_mean = round(float(c_ndvi), 3) if c_ndvi is not None else None
    lst_mean = round(float(c_lst), 1) if c_lst is not None else None
    lst_level = round(float(disk_raw["LST_RAW_mean"]), 1) if disk_raw.get("LST_RAW_mean") is not None else lst_ref_level
    ndvi_min = round(float(disk_raw["NDVI_p2"]), 2) if disk_raw.get("NDVI_p2") is not None else None
    ndvi_max = round(float(disk_raw["NDVI_p98"]), 2) if disk_raw.get("NDVI_p98") is not None else None
    lst_min = round(float(disk_raw["LST_C_p2"]), 1) if disk_raw.get("LST_C_p2") is not None else None
    lst_p90 = round(float(disk_raw["LST_C_p90"]), 1) if disk_raw.get("LST_C_p90") is not None else None
    lst_max = round(float(disk_raw["LST_C_p98"]), 1) if disk_raw.get("LST_C_p98") is not None else None

    tree_cover_pct = round(float(disk_raw["TREE_mean"]) * 100.0, 1) if disk_raw.get("TREE_mean") is not None else None
    bare_or_built_pct = round(float(disk_raw["BARE_mean"]) * 100.0, 1) if disk_raw.get("BARE_mean") is not None else None

    clean_obs_mean = round(float(disk_raw.get("S2_OBS_mean") or 0.0), 2)
    cloud_free_fraction = round(float(disk_raw.get("S2_CF_mean") or 0.0), 3)
    obs3_fraction = round(float(disk_raw.get("S2_OBS3_mean") or 0.0), 3)
    clean_obs_share = round(min(1.0, clean_obs_mean / max(1, s2_count)), 3) if s2_count > 0 else 0.0

    lst_clean_obs_mean = round(float(disk_raw.get("LST_OBS_mean") or 0.0), 2)
    lst_cloud_free_fraction = round(float(disk_raw.get("LST_CF_mean") or 0.0), 3)
    lst_obs3_fraction = round(float(disk_raw.get("LST_OBS3_mean") or 0.0), 3)
    lst_clean_obs_share = round(min(1.0, lst_clean_obs_mean / max(1, lst_count)), 3) if lst_count > 0 else 0.0

    ndvi_delta = round(float(c_ndvi) - float(r_ndvi), 3) if (c_ndvi is not None and r_ndvi is not None) else None
    lst_delta = round(float(c_lst) - float(r_lst), 1) if (c_lst is not None and r_lst is not None) else None

    # 5. Populate unit_stats from batched reduceRegions result
    unit_stats: dict[str, dict[str, Any]] = {}
    unit_rows: list[dict[str, Any]] = []
    plantable_ha_total = 0.0
    if ee_feats:
        if True:
            by_id = {
                item.get("properties", {}).get("unit_id"): item.get("properties", {})
                for item in fc_res.get("features", [])
                if item.get("properties", {}).get("unit_id")
            }
            # Approximate H3 cell area in ha (res 9 ~ 10.5 ha, res 8 ~ 73.7 ha)
            approx_cell_ha = 73.7 if focus.h3_res <= 8 else 10.5
            for f in features:
                props = f["properties"]
                uid = props["id"]
                p_res = by_id.get(uid, {})
                m_ndvi = round(float(p_res["NDVI"]), 3) if p_res.get("NDVI") is not None else None
                m_lst = round(float(p_res["LST_C"]), 1) if p_res.get("LST_C") is not None else None
                m_tree = round(float(p_res["TREE"]) * 100.0, 1) if p_res.get("TREE") is not None else None
                w_share = float(p_res.get("WC_WATER") or 0.0)
                wet_share = float(p_res.get("WC_WET") or 0.0)
                p_share = float(p_res.get("PLANTABLE") or 0.0)
                p_ha = round(p_share * approx_cell_ha, 2)
                plantable_ha_total += p_ha
                pop_val = round(float(p_res.get("POP") or 0.0) * approx_cell_ha, 0)
                row = {
                    "id": uid,
                    "name": props.get("name"),
                    "distance_km": props.get("distance_km"),
                    "direction": props.get("direction"),
                    "mean_ndvi": m_ndvi,
                    "lst_celsius": m_lst,
                    "tree_cover_pct": m_tree,
                    "area_ha": approx_cell_ha,
                    "plantable_ha": p_ha,
                    "population": pop_val,
                    "vulnerable_sites": 0,
                    "excluded_wet_water": (w_share > 0.50) or (wet_share > 0.50),
                }
                unit_rows.append(row)

    unit_rows, hotspot_share = classify_hotspots_for_units(unit_rows, ring_lst=r_lst, ring_km=focus.radius_km * 2)
    score_priority_units(unit_rows, pixel_stats=pixel_correlation)
    for row in unit_rows:
        unit_stats[row["id"]] = row

    satellites: list[str] = []
    if s2_count > 0:
        satellites.append("Sentinel-2")
    if lst_count > 0:
        satellites.append("Landsat 8/9")

    ndvi_conf = _classify_confidence(s2_count, obs3_fraction, clean_obs_mean, cloud_free_fraction)
    lst_conf = _classify_confidence(lst_count, lst_obs3_fraction, lst_clean_obs_mean, lst_cloud_free_fraction)

    return {
        "ndvi_mean": ndvi_mean,
        "lst_mean": lst_mean,
        "lst_level": lst_level,
        "ndvi_min": ndvi_min,
        "ndvi_max": ndvi_max,
        "lst_min": lst_min,
        "lst_p90": lst_p90,
        "lst_max": lst_max,
        "tree_cover_pct": tree_cover_pct,
        "bare_or_built_pct": bare_or_built_pct,
        "hotspot_share": hotspot_share,
        "plantable_ha_total": round(plantable_ha_total, 2),
        "building_footprints_available": building_footprints_available,
        "mask_confidence": mask_confidence,
        "mask_notice": mask_notice,
        "water_dominated": False,
        "water_fraction": round(water_frac, 3),
        "notice": None,
        "vs_surroundings": {
            "ring_radius_km": focus.radius_km * 2,
            "ndvi_delta": ndvi_delta,
            "lst_delta": lst_delta,
            "note": _surroundings_note(ndvi_delta, lst_delta, focus.radius_km * 2),
        },
        "unit_stats": unit_stats,
        "pixel_correlation": pixel_correlation,
        "satellites": satellites,
        "scene_count": total_scenes,
        "clean_obs_mean": clean_obs_mean,
        "cloud_free_fraction": cloud_free_fraction,
        "obs3_fraction": obs3_fraction,
        "clean_obs_share": clean_obs_share,
        "lst_confidence": lst_conf,
        "lst_clean_obs_mean": lst_clean_obs_mean,
        "lst_cloud_free_fraction": lst_cloud_free_fraction,
        "lst_obs3_fraction": lst_obs3_fraction,
        "lst_clean_obs_share": lst_clean_obs_share,
        "image_dates": {
            "start": start,
            "end": end,
            "s2_latest": s2_latest,
            "lst_latest": lst_latest,
        },
        "confidence": ndvi_conf,
        "data_source": "earth_engine",
        "timings_ms": timings_ms,
    }


def get_local_stage2_stats(focus: Focus, period: str, units: dict[str, Any]) -> dict[str, Any]:
    """Return cached or freshly computed Stage 2-4 NDVI, LST, hotspot, correlation, and priority stats."""
    lock_key = f"{focus.cache_key}:{period.lower()}"
    with _CACHE_LOCK:
        req_lock = _INFLIGHT_LOCKS.setdefault(lock_key, threading.Lock())

    with req_lock:
        t_cache_read = time.perf_counter()
        cached = get_cached_stage2_stats(focus.cache_key, period)
        cache_read_ms = round((time.perf_counter() - t_cache_read) * 1000, 1)
        if cached is not None:
            timing_logger.info(json.dumps({
                "endpoint": "get_local_stage2_stats",
                "cache_key": focus.cache_key,
                "period": period,
                "cache_hit": True,
                "phases": {"cache_read": cache_read_ms},
                "total_ms": cache_read_ms,
            }))
            return cached

        try:
            t_gee_start = time.perf_counter()
            result = _compute_stage2_from_gee(focus, period, units)
            gee_total_ms = round((time.perf_counter() - t_gee_start) * 1000, 1)
        except Exception as exc:
            logger.warning("Stage 2-4 GEE computation failed for %s (%s): %s", focus.cache_key, period, exc)
            start, end = resolve_period_dates(period, lat=focus.lat, lng=focus.lng)
            return {
                "ndvi_mean": None,
                "lst_mean": None,
                "lst_level": None,
                "ndvi_min": None,
                "ndvi_max": None,
                "lst_min": None,
                "lst_p90": None,
                "lst_max": None,
                "tree_cover_pct": None,
                "bare_or_built_pct": None,
                "hotspot_share": None,
                "plantable_ha_total": 0.0,
                "building_footprints_available": False,
                "mask_confidence": "unavailable",
                "mask_notice": "Plantable mask unavailable.",
                "vs_surroundings": {
                    "ring_radius_km": focus.radius_km * 2,
                    "ndvi_delta": None,
                    "lst_delta": None,
                    "note": "Satellite statistics temporarily unavailable.",
                },
                "unit_stats": {},
                "pixel_correlation": None,
                "satellites": [],
                "scene_count": 0,
                "clean_obs_mean": None,
                "cloud_free_fraction": None,
                "obs3_fraction": None,
                "clean_obs_share": None,
                "lst_confidence": "unavailable",
                "lst_clean_obs_mean": None,
                "lst_cloud_free_fraction": None,
                "lst_obs3_fraction": None,
                "lst_clean_obs_share": None,
                "image_dates": {"start": start, "end": end},
                "confidence": "unavailable",
                "data_source": "none",
                "cached": False,
            }

        if result.get("confidence") != "unavailable":
            t_cache_write = time.perf_counter()
            _save_stage2_cache(focus.cache_key, period, result)
            cache_write_ms = round((time.perf_counter() - t_cache_write) * 1000, 1)
        else:
            cache_write_ms = 0.0

        gee_phases = result.get("timings_ms", {})
        total_ms = cache_read_ms + gee_total_ms + cache_write_ms
        timing_logger.info(json.dumps({
            "endpoint": "get_local_stage2_stats",
            "cache_key": focus.cache_key,
            "period": period,
            "cache_hit": False,
            "phases": {"cache_read": cache_read_ms, "gee_compute": gee_total_ms, "cache_write": cache_write_ms, **gee_phases},
            "total_ms": total_ms,
        }))
        return {**result, "cached": False}


def _job_path(job_id: str) -> Path:
    safe = "".join(ch for ch in job_id if ch.isalnum() or ch in ("-", "_"))
    return LOCAL_JOBS_DIR / f"{safe}.json"


def _write_job(job_id: str, payload: dict[str, Any]) -> None:
    LOCAL_JOBS_DIR.mkdir(parents=True, exist_ok=True)
    _job_path(job_id).write_text(json.dumps(payload), encoding="utf-8")


def get_local_job(job_id: str) -> dict[str, Any] | None:
    p = _job_path(job_id)
    if not p.exists():
        return None
    try:
        return json.loads(p.read_text(encoding="utf-8"))
    except Exception:
        return None


def create_local_job(focus: Focus, period: str, units: dict[str, Any]) -> dict[str, Any]:
    cached = get_cached_stage2_stats(focus.cache_key, period)
    job_id = str(uuid.uuid4())[:12]
    if cached is not None:
        done_payload = {"job_id": job_id, "status": "done", "cache_key": focus.cache_key, "period": period, "cached": True}
        _write_job(job_id, done_payload)
        return done_payload

    _write_job(job_id, {"job_id": job_id, "status": "queued", "cache_key": focus.cache_key, "period": period})

    def _run() -> None:
        try:
            _write_job(job_id, {"job_id": job_id, "status": "measuring", "cache_key": focus.cache_key, "period": period})
            res = get_local_stage2_stats(focus, period, units)
            _write_job(job_id, {"job_id": job_id, "status": "interpreting", "cache_key": focus.cache_key, "period": period})
            if res.get("confidence") == "unavailable" and not res.get("water_dominated"):
                _write_job(job_id, {"job_id": job_id, "status": "failed", "error": "Satellite statistics unavailable."})
            else:
                _write_job(job_id, {"job_id": job_id, "status": "done", "cache_key": focus.cache_key, "period": period, "cached": False})
        except Exception as exc:
            _write_job(job_id, {"job_id": job_id, "status": "failed", "error": str(exc)})

    threading.Thread(target=_run, daemon=True).start()
    return {"job_id": job_id, "status": "queued", "cache_key": focus.cache_key, "period": period}


def get_local_trend(focus: Focus, months: int = 12) -> dict[str, Any]:
    """Compute and cache a monthly MODIS Terra LST + Sentinel-2 NDVI trend over the focus circle."""
    import datetime

    cache_path = LOCAL_CACHE_DIR / f"{focus.cache_key}_trend_{months}_v2.json"
    if cache_path.exists():
        try:
            age_sec = time.time() - cache_path.stat().st_mtime
            if age_sec < 7 * 86400:
                return json.loads(cache_path.read_text(encoding="utf-8"))
        except Exception:
            pass

    try:
        init_ee()
        aoi = ee.Geometry.Point([focus.snapped_lng, focus.snapped_lat]).buffer(focus.radius_km * 1000.0)
        today = datetime.date.today().replace(day=1)
        month_specs: list[tuple[str, str, str]] = []
        y, m = today.year, today.month
        for _ in range(months):
            m -= 1
            if m == 0:
                m = 12
                y -= 1
            start_d = datetime.date(y, m, 1)
            next_m = datetime.date(y + (1 if m == 12 else 0), (1 if m == 12 else m + 1), 1)
            month_specs.append((start_d.strftime("%b '%y"), start_d.isoformat(), next_m.isoformat()))
        month_specs.reverse()

        def _month_feat(spec: tuple[str, str, str]) -> ee.Feature:
            label, s_str, e_str = spec
            modis = (
                ee.ImageCollection("MODIS/061/MOD11A2")
                .filterBounds(aoi)
                .filterDate(s_str, e_str)
                .select("LST_Day_1km")
                .map(lambda img: img.multiply(0.02).subtract(273.15).rename("LST_C"))
            )
            lst_val = ee.Algorithms.If(
                modis.size().gt(0),
                modis.mean().reduceRegion(ee.Reducer.mean(), aoi, 1000, maxPixels=1e6).get("LST_C"),
                None,
            )

            s2 = (
                ee.ImageCollection("COPERNICUS/S2_SR_HARMONIZED")
                .filterBounds(aoi)
                .filterDate(s_str, e_str)
                .filter(ee.Filter.lt("CLOUDY_PIXEL_PERCENTAGE", 70))
                .map(
                    lambda img: img.normalizedDifference(["B8", "B4"])
                    .rename("NDVI")
                    .updateMask(
                        img.select("SCL")
                        .neq(0)
                        .And(img.select("SCL").neq(1))
                        .And(img.select("SCL").neq(3))
                        .And(img.select("SCL").neq(6))
                        .And(img.select("SCL").neq(8))
                        .And(img.select("SCL").neq(9))
                        .And(img.select("SCL").neq(10))
                        .And(img.select("SCL").neq(11))
                    )
                )
            )
            ndvi_val = ee.Algorithms.If(
                s2.size().gt(0),
                s2.median().reduceRegion(ee.Reducer.mean(), aoi, 60, maxPixels=1e6).get("NDVI"),
                None,
            )
            return ee.Feature(None, {"month": label, "ndvi": ndvi_val, "temp": lst_val})

        fc = ee.FeatureCollection([_month_feat(spec) for spec in month_specs])
        feats = with_retry(lambda: fc.getInfo()).get("features", [])
        points = []
        for f in feats:
            p = f.get("properties") or {}
            if p.get("ndvi") is not None and p.get("temp") is not None:
                points.append(
                    {
                        "month": p["month"],
                        "ndvi": round(float(p["ndvi"]), 3),
                        "temp": round(float(p["temp"]), 1),
                        "confidence": "medium",
                        "data_source": "modis+s2",
                    }
                )
        result = {
            "available": len(points) >= 3,
            "note": None if len(points) >= 3 else "Insufficient cloud-free monthly observations.",
            "points": points,
        }
        if result["available"]:
            LOCAL_CACHE_DIR.mkdir(parents=True, exist_ok=True)
            cache_path.write_text(json.dumps(result), encoding="utf-8")
        return result
    except Exception as exc:
        logger.warning("Local trend computation failed: %s", exc)
        return {"available": False, "note": "12-month trend temporarily unavailable.", "points": []}
