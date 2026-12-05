import json
import asyncio
import logging
from typing import Any, Literal
from pydantic import BaseModel, Field

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from sqlalchemy.orm import Session
from starlette.concurrency import run_in_threadpool

from app.config import get_settings
from app.utils.timing import start_timing, clear_timing
from app.services.place_naming import enrich_units_with_names

logger = logging.getLogger(__name__)
timing_logger = logging.getLogger("app.timing")
from app.db.session import get_db
from app.schemas.api import (
    LocalCorrelationResponse,
    LocalHotspotsResponse,
    LocalSummaryResponse,
    TrendResponse,
    make_local_meta,
)
from app.seasons import periods_for_location, resolve_period_dates
from app.services.external_apis import fetch_open_meteo_weather
from app.services.gee_tiles import get_layer_tile_descriptor, inspect_point_fast
from app.services.geo_focus import GeoFocusError, resolve_focus
from app.services.geocoder import GeocoderError, reverse_geocode
from app.services.h3_units import build_units_geojson
from app.services.local_metrics import (
    PLANTING_ASSUMPTIONS,
    PRIORITY_WEIGHTS,
    compute_local_correlation,
    create_local_job,
    get_cached_stage2_stats,
    get_local_job,
    get_local_stage2_stats,
)

router = APIRouter(prefix="/api/v1")

ERROR_HTTP = {
    "invalid_radius": 400,
    "area_too_large": 400,
    "geocoder_failure": 502,
    "water_only": 422,
    "no_imagery": 404,
    "quota_reached": 429,
}


def _raise_focus(exc: GeoFocusError) -> None:
    raise HTTPException(
        status_code=ERROR_HTTP.get(exc.code, 400),
        detail={"code": exc.code, "message": exc.message},
    )


def _focus_or_400(lat: float, lng: float, radius_km: float):
    try:
        return resolve_focus(lat, lng, radius_km)
    except GeoFocusError as exc:
        _raise_focus(exc)


async def _focus_name(lat: float, lng: float, provided: str | None) -> str | None:
    if provided and provided.strip():
        return provided.strip()
    try:
        result = await reverse_geocode(lat, lng)
    except GeocoderError as exc:
        raise HTTPException(
            status_code=ERROR_HTTP["geocoder_failure"],
            detail={"code": "geocoder_failure", "message": exc.message},
        ) from exc
    if result:
        return result.get("name")
    return None


def _monsoon_notice(period: str) -> str | None:
    if period.lower() == "monsoon":
        return (
            "Limited by clouds, lower confidence. Optical NDVI and LST may be sparse "
            "in monsoon; radar estimation is not enabled yet. Satellite data is latest "
            "available imagery, not real time."
        )
    return None


@router.get("/local/tiles/{layer}")
def local_tiles(
    request: Request,
    response: Response,
    layer: Literal["ndvi", "lst"],
    lat: float = Query(..., ge=-90.0, le=90.0),
    lng: float = Query(..., ge=-180.0, le=180.0),
    r: float = Query(3.0),
    period: str = Query("summer"),
    db: Session = Depends(get_db),
):
    timer = start_timing()
    with timer.measure("focus_resolve"):
        focus = _focus_or_400(lat, lng, r)
    start, end = resolve_period_dates(period, lat=focus.lat, lng=focus.lng)
    meta = make_local_meta(
        period,
        period_start=start,
        period_end=end,
        image_dates={"start": start, "end": end},
        satellites=["Sentinel-2"] if layer == "ndvi" else ["Landsat 8/9"],
        data_source="sentinel-2" if layer == "ndvi" else "landsat",
        confidence="unavailable",
    )
    try:
        with timer.measure("tile_descriptor"):
            desc = get_layer_tile_descriptor(
                db=db,
                lat=focus.snapped_lat,
                lon=focus.snapped_lng,
                season=period,
                layer=layer,
                city_id=None,
                base_url=str(request.base_url),
                radius_km=focus.radius_km,
            )
        desc["cache_key"] = focus.cache_key
        desc["radius_km"] = focus.radius_km
        with timer.measure("cache_read"):
            cached_stats = get_cached_stage2_stats(focus.cache_key, period)
        if cached_stats:
            if layer == "ndvi" and cached_stats.get("ndvi_min") is not None:
                desc["min"] = cached_stats["ndvi_min"]
                desc["max"] = cached_stats["ndvi_max"]
            elif layer == "lst" and cached_stats.get("lst_min") is not None:
                desc["min"] = cached_stats["lst_min"]
                desc["max"] = cached_stats["lst_max"]
        desc["meta"] = meta.model_dump()
        response.headers["Server-Timing"] = timer.to_server_timing_header()
        timing_logger.info(json.dumps({"endpoint": "/local/tiles", "layer": layer, "params": {"lat": lat, "lng": lng, "r": r, "period": period}, "cache_hit": bool(cached_stats), **timer.to_dict()}))
        clear_timing()
        return desc
    except HTTPException as exc:
        if exc.status_code in (503, 404):
            return {
                "tile_url": None,
                "place_key": focus.cache_key,
                "cache_key": focus.cache_key,
                "layer": layer,
                "period": period,
                "radius_km": focus.radius_km,
                "meta": meta.model_dump(),
                "error": {"code": "no_imagery" if exc.status_code == 404 else "gee_unavailable", "message": exc.detail},
            }
        raise


@router.get("/local/summary", response_model=LocalSummaryResponse)
async def local_summary(
    response: Response,
    lat: float = Query(..., ge=-90.0, le=90.0),
    lng: float = Query(..., ge=-180.0, le=180.0),
    r: float = Query(3.0),
    period: str = Query("summer"),
    name: str | None = Query(None),
):
    timer = start_timing()
    with timer.measure("focus_resolve"):
        focus = _focus_or_400(lat, lng, r)
    with timer.measure("period_resolve"):
        start, end = resolve_period_dates(period, lat=focus.lat, lng=focus.lng)
    searched_name = name.strip() if name and name.strip() else None

    async def _safe_reverse_geocode() -> str | None:
        try:
            return await asyncio.wait_for(_focus_name(focus.lat, focus.lng, None), timeout=2.0)
        except (HTTPException, asyncio.TimeoutError):
            return None

    with timer.measure("build_units"):
        units = await run_in_threadpool(build_units_geojson, focus, searched_name)

    with timer.measure("compute_stats"):
        if searched_name:
            # Run optional suburb lookup concurrently so Nominatim adds 0ms to critical path
            rev_name, stats = await asyncio.gather(
                _safe_reverse_geocode(),
                run_in_threadpool(get_local_stage2_stats, focus, period, units),
            )
            focus_name = searched_name
        else:
            rev_name = await _safe_reverse_geocode()
            focus_name = rev_name
            if focus_name:
                units = await run_in_threadpool(build_units_geojson, focus, focus_name)
            stats = await run_in_threadpool(get_local_stage2_stats, focus, period, units)

    suburb_name = rev_name if (searched_name and rev_name and rev_name.lower() != searched_name.lower()) else None
    
    # Add Server-Timing header
    response.headers["Server-Timing"] = timer.to_server_timing_header()
    timing_logger.info(json.dumps({"endpoint": "/local/summary", "params": {"lat": lat, "lng": lng, "r": r, "period": period}, **timer.to_dict()}))
    clear_timing()
    ndvi_mean = stats.get("ndvi_mean")
    tree_cover_pct = stats.get("tree_cover_pct")
    hotspot_share = stats.get("hotspot_share")
    vs_surr = stats.get("vs_surroundings") or {}
    health_score = None
    health_components: dict[str, float] = {}
    if not stats.get("water_dominated") and ndvi_mean is not None and tree_cover_pct is not None:
        from app.pipeline.metrics import compute_health_score

        uhi_c = max(0.0, -(vs_surr.get("lst_delta") or 0.0))
        hs, _label, comp = compute_health_score(
            float(tree_cover_pct),
            float((hotspot_share or 0.0) * 100.0),
            float(ndvi_mean),
            float(uhi_c),
        )
        health_score = hs
        health_components = comp

    return LocalSummaryResponse(
        meta=make_local_meta(
            period,
            period_start=start,
            period_end=end,
            image_dates=stats.get("image_dates") or {"start": start, "end": end},
            satellites=stats.get("satellites") or [],
            scene_count=stats.get("scene_count") or 0,
            confidence=stats.get("confidence") if stats.get("water_dominated") else (stats.get("confidence") or "unavailable"),
            clean_obs_mean=stats.get("clean_obs_mean"),
            cloud_free_fraction=stats.get("cloud_free_fraction"),
            obs3_fraction=stats.get("obs3_fraction"),
            clean_obs_share=stats.get("clean_obs_share"),
            lst_confidence=stats.get("lst_confidence") if stats.get("water_dominated") else (stats.get("lst_confidence") or "unavailable"),
            lst_clean_obs_mean=stats.get("lst_clean_obs_mean"),
            lst_cloud_free_fraction=stats.get("lst_cloud_free_fraction"),
            lst_obs3_fraction=stats.get("lst_obs3_fraction"),
            lst_clean_obs_share=stats.get("lst_clean_obs_share"),
            data_source=stats.get("data_source") or "none",
        ),
        lat=round(focus.lat, 4),
        lng=round(focus.lng, 4),
        radius_km=focus.radius_km,
        name=focus_name,
        suburb_name=suburb_name,
        cache_key=focus.cache_key,
        h3_res=focus.h3_res,
        periods=list(periods_for_location(focus.lat, focus.lng)),
        ndvi_mean=stats.get("ndvi_mean"),
        ndvi_min=stats.get("ndvi_min"),
        ndvi_max=stats.get("ndvi_max"),
        tree_cover_pct=stats.get("tree_cover_pct"),
        bare_or_built_pct=stats.get("bare_or_built_pct"),
        lst_mean=stats.get("lst_mean"),
        lst_min=stats.get("lst_min"),
        lst_p90=stats.get("lst_p90"),
        lst_max=stats.get("lst_max"),
        hotspot_share=stats.get("hotspot_share"),
        health_score=health_score,
        health_components=health_components,
        water_dominated=bool(stats.get("water_dominated")),
        water_fraction=stats.get("water_fraction"),
        notice=stats.get("notice"),
        vs_surroundings=stats.get("vs_surroundings")
        or {
            "ring_radius_km": focus.radius_km * 2,
            "ndvi_delta": None,
            "lst_delta": None,
            "note": "hotter / greener than surroundings is filled when imagery is analysed",
        },
        units_count=len(units["features"]),
        monsoon_notice=_monsoon_notice(period),
    )


@router.get("/local/units")
async def local_units(
    response: Response,
    lat: float = Query(..., ge=-90.0, le=90.0),
    lng: float = Query(..., ge=-180.0, le=180.0),
    r: float = Query(3.0),
    period: str = Query("summer"),
    name: str | None = Query(None),
    lang: str = Query("en", max_length=5),
):
    timer = start_timing()
    with timer.measure("focus_resolve"):
        focus = _focus_or_400(lat, lng, r)
    start, end = resolve_period_dates(period, lat=focus.lat, lng=focus.lng)
    focus_name = name.strip() if name and name.strip() else None
    if not focus_name:
        try:
            focus_name = await asyncio.wait_for(_focus_name(focus.lat, focus.lng, None), timeout=2.0)
        except (HTTPException, asyncio.TimeoutError):
            focus_name = None
    with timer.measure("build_units"):
        collection = await run_in_threadpool(build_units_geojson, focus, focus_name)

    async def _enrich_names():
        try:
            return await asyncio.wait_for(
                run_in_threadpool(
                    enrich_units_with_names,
                    units_geojson=collection,
                    focus_lat=focus.lat,
                    focus_lng=focus.lng,
                    focus_name=focus_name or "this area",
                    radius_km=focus.radius_km,
                    lang=lang,
                ),
                timeout=2.5,
            )
        except asyncio.TimeoutError:
            logger.warning("Place naming timed out after 2.5s; returning geometric H3 names.")
            return {
                "geojson": collection,
                "overpass_success": False,
                "overpass_elapsed_ms": 2500,
                "cache_hit": False,
            }

    with timer.measure("compute_stats_and_naming"):
        stats, naming_result = await asyncio.gather(
            run_in_threadpool(get_local_stage2_stats, focus, period, collection),
            _enrich_names(),
        )

    collection = naming_result["geojson"]
    unit_stats = stats.get("unit_stats") or {}
    for feat in collection.get("features", []):
        uid = feat.get("properties", {}).get("id")
        if uid and uid in unit_stats:
            feat["properties"]["mean_ndvi"] = unit_stats[uid].get("mean_ndvi")
            feat["properties"]["lst_celsius"] = unit_stats[uid].get("lst_celsius")
            feat["properties"]["tree_cover_pct"] = unit_stats[uid].get("tree_cover_pct")
            feat["properties"]["hotspot"] = bool(unit_stats[uid].get("hotspot", False))
            feat["properties"]["lst_delta_vs_ring"] = unit_stats[uid].get("lst_delta_vs_ring")
            feat["properties"]["reason"] = unit_stats[uid].get("reason")
            feat["properties"]["priority_score"] = unit_stats[uid].get("priority_score")
            feat["properties"]["trees_needed"] = unit_stats[uid].get("trees_needed")
            feat["properties"]["plantation_reasoning"] = unit_stats[uid].get("plantation_reasoning")
            feat["properties"]["rank"] = unit_stats[uid].get("rank")
    collection["meta"] = make_local_meta(
        period,
        period_start=start,
        period_end=end,
        image_dates=stats.get("image_dates") or {"start": start, "end": end},
        satellites=stats.get("satellites") or [],
        scene_count=stats.get("scene_count") or 0,
        confidence=stats.get("confidence") or "unavailable",
        clean_obs_mean=stats.get("clean_obs_mean"),
        cloud_free_fraction=stats.get("cloud_free_fraction"),
        lst_confidence=stats.get("lst_confidence") or "unavailable",
        lst_clean_obs_mean=stats.get("lst_clean_obs_mean"),
        lst_cloud_free_fraction=stats.get("lst_cloud_free_fraction"),
        data_source=stats.get("data_source") or "none",
    ).model_dump()
    collection["meta"]["overpass_success"] = naming_result.get("overpass_success", False)
    collection["meta"]["overpass_elapsed_ms"] = naming_result.get("overpass_elapsed_ms", 0)
    collection["meta"]["overpass_cache_hit"] = naming_result.get("cache_hit", False)
    
    response.headers["Server-Timing"] = timer.to_server_timing_header()
    timing_logger.info(json.dumps({"endpoint": "/local/units", "params": {"lat": lat, "lng": lng, "r": r, "period": period}, **timer.to_dict()}))
    clear_timing()
    return collection


@router.get("/local/hotspots", response_model=LocalHotspotsResponse)
def local_hotspots(
    lat: float = Query(..., ge=-90.0, le=90.0),
    lng: float = Query(..., ge=-180.0, le=180.0),
    r: float = Query(3.0),
    period: str = Query("summer"),
    limit: int = Query(5, ge=1, le=50),
):
    focus = _focus_or_400(lat, lng, r)
    start, end = resolve_period_dates(period, lat=lat, lng=lng)
    units = build_units_geojson(focus, None)
    stats = get_local_stage2_stats(focus, period, units)
    rows = list((stats.get("unit_stats") or {}).values())
    hotspots = sorted(
        [u for u in rows if u.get("hotspot") and u.get("lst_celsius") is not None],
        key=lambda u: float(u["lst_celsius"]),
        reverse=True,
    )[:limit]
    note = None if hotspots else ("Mostly water — no thermal hotspots." if stats.get("water_dominated") else "No clear hotspots in this area")
    return LocalHotspotsResponse(
        meta=make_local_meta(
            period,
            period_start=start,
            period_end=end,
            image_dates=stats.get("image_dates") or {"start": start, "end": end},
            satellites=stats.get("satellites") or [],
            scene_count=stats.get("scene_count") or 0,
            confidence=stats.get("confidence") or "unavailable",
            clean_obs_mean=stats.get("clean_obs_mean"),
            cloud_free_fraction=stats.get("cloud_free_fraction"),
            lst_confidence=stats.get("lst_confidence") or "unavailable",
            lst_clean_obs_mean=stats.get("lst_clean_obs_mean"),
            lst_cloud_free_fraction=stats.get("lst_cloud_free_fraction"),
            data_source=stats.get("data_source") or "none",
        ),
        items=hotspots,
        note=note,
    )


@router.get("/local/priority-zones", response_model=None)
def local_priority_zones(
    lat: float = Query(..., ge=-90.0, le=90.0),
    lng: float = Query(..., ge=-180.0, le=180.0),
    r: float = Query(3.0),
    period: str = Query("summer"),
    limit: int = Query(50, ge=1, le=200),
    min_score: float = Query(0.0, ge=0.0, le=100.0),
    min_area_ha: float = Query(0.0, ge=0.0),
    near_vulnerable: bool = Query(False),
    format: Literal["json", "csv", "geojson"] = "json",
):
    focus = _focus_or_400(lat, lng, r)
    start, end = resolve_period_dates(period, lat=lat, lng=lng)
    units = build_units_geojson(focus, None)
    stats = get_local_stage2_stats(focus, period, units)
    unit_stats = stats.get("unit_stats") or {}

    ranked = sorted(
        [
            u for u in unit_stats.values()
            if u.get("priority_score") is not None
            and float(u["priority_score"]) >= min_score
            and float(u.get("plantable_ha") or 0.0) >= min_area_ha
            and (not near_vulnerable or int(u.get("vulnerable_sites") or 0) > 0)
        ],
        key=lambda x: float(x["priority_score"]),
        reverse=True,
    )[:limit]

    meta = make_local_meta(
        period,
        period_start=start,
        period_end=end,
        image_dates=stats.get("image_dates") or {"start": start, "end": end},
        satellites=stats.get("satellites") or [],
        scene_count=stats.get("scene_count") or 0,
        confidence=stats.get("confidence") or "unavailable",
        clean_obs_mean=stats.get("clean_obs_mean"),
        cloud_free_fraction=stats.get("cloud_free_fraction"),
        obs3_fraction=stats.get("obs3_fraction"),
        clean_obs_share=stats.get("clean_obs_share"),
        lst_confidence=stats.get("lst_confidence") or "unavailable",
        lst_clean_obs_mean=stats.get("lst_clean_obs_mean"),
        lst_cloud_free_fraction=stats.get("lst_cloud_free_fraction"),
        lst_obs3_fraction=stats.get("lst_obs3_fraction"),
        lst_clean_obs_share=stats.get("lst_clean_obs_share"),
        data_source=stats.get("data_source") or "none",
    )

    if format == "geojson":
        ranked_ids = {u["id"]: u for u in ranked}
        feats = []
        for f in units.get("features", []):
            uid = f["properties"]["id"]
            if uid in ranked_ids:
                f["properties"].update(ranked_ids[uid])
                feats.append(f)
        return {"type": "FeatureCollection", "features": feats, "meta": meta.model_dump()}

    if format == "csv":
        import csv
        import io
        from fastapi.responses import PlainTextResponse

        buf = io.StringIO()
        w = csv.writer(buf)
        w.writerow(["rank", "name", "distance_km", "direction", "priority_score", "plantable_ha", "lst_celsius", "mean_ndvi", "trees_needed", "expected_cooling_c", "reason"])
        for u in ranked:
            w.writerow([
                u.get("rank"), u.get("name"), u.get("distance_km"), u.get("direction"),
                u.get("priority_score"), u.get("plantable_ha"), u.get("lst_celsius"),
                u.get("mean_ndvi"), u.get("trees_needed"), u.get("expected_cooling_c"),
                u.get("plantation_reasoning"),
            ])
        return PlainTextResponse(
            buf.getvalue(),
            media_type="text/csv",
            headers={"Content-Disposition": 'attachment; filename="priority-zones.csv"'},
        )

    note = None if ranked else "No suitable plantable land found in this area"
    return {
        "meta": meta.model_dump(),
        "total": len(ranked),
        "items": ranked,
        "note": note,
        "plantable_ha_total": stats.get("plantable_ha_total", 0.0),
        "building_footprints_available": stats.get("building_footprints_available", False),
        "mask_confidence": stats.get("mask_confidence", "unavailable"),
        "mask_notice": stats.get("mask_notice"),
        "weights": PRIORITY_WEIGHTS,
        "assumptions": PLANTING_ASSUMPTIONS,
    }


@router.get("/local/correlation", response_model=LocalCorrelationResponse)
def local_correlation(
    lat: float = Query(..., ge=-90.0, le=90.0),
    lng: float = Query(..., ge=-180.0, le=180.0),
    r: float = Query(3.0),
    period: str = Query("summer"),
):
    focus = _focus_or_400(lat, lng, r)
    start, end = resolve_period_dates(period, lat=lat, lng=lng)
    units = build_units_geojson(focus, None)
    stats = get_local_stage2_stats(focus, period, units)
    rows = list((stats.get("unit_stats") or {}).values())
    corr = compute_local_correlation(rows)
    note = corr.get("warning") or corr.get("caption")
    return LocalCorrelationResponse(
        meta=make_local_meta(
            period,
            period_start=start,
            period_end=end,
            image_dates=stats.get("image_dates") or {"start": start, "end": end},
            satellites=stats.get("satellites") or [],
            scene_count=stats.get("scene_count") or 0,
            confidence=stats.get("confidence") or "unavailable",
            clean_obs_mean=stats.get("clean_obs_mean"),
            cloud_free_fraction=stats.get("cloud_free_fraction"),
            lst_confidence=stats.get("lst_confidence") or "unavailable",
            lst_clean_obs_mean=stats.get("lst_clean_obs_mean"),
            lst_cloud_free_fraction=stats.get("lst_cloud_free_fraction"),
            data_source=stats.get("data_source") or "none",
        ),
        points=corr["points"],
        trend=corr.get("trend"),
        r=corr.get("r"),
        r_squared=corr.get("r_squared"),
        note=note,
    )


@router.get("/local/point")
def local_point(
    lat: float = Query(..., ge=-90.0, le=90.0),
    lng: float = Query(..., ge=-180.0, le=180.0),
    period: str = Query("summer"),
    layers: str = Query("ndvi,lst"),
    db: Session = Depends(get_db),
):
    start, end = resolve_period_dates(period, lat=lat, lng=lng)
    meta = make_local_meta(period, period_start=start, period_end=end)
    try:
        payload = inspect_point_fast(
            db=db,
            lat=lat,
            lng=lng,
            period=period,
            layers=layers,
            place_key=None,
            include_official_wards=get_settings().enable_official_wards,
        )
        pt_sats = [s for s in (payload.get("satellite"), payload.get("lst_source")) if s]
        payload["meta"] = make_local_meta(
            period,
            period_start=start,
            period_end=end,
            image_dates=payload.get("image_dates") or {"start": start, "end": end},
            satellites=pt_sats,
            scene_count=int(payload.get("scene_count") or 0),
            confidence=str(payload.get("confidence") or "high"),
            data_source=str(payload.get("data_source") or "sentinel-2"),
        ).model_dump()
        payload["label_note"] = "Latest satellite reading, not live."
        return payload
    except Exception:
        return {
            "lat": lat,
            "lng": lng,
            "ndvi": None,
            "lst_celsius": None,
            "meta": meta.model_dump(),
            "label_note": "Latest satellite reading, not live.",
            "confidence": "unavailable",
        }


@router.get("/local/weather")
async def local_weather(
    lat: float = Query(..., ge=-90.0, le=90.0),
    lng: float = Query(..., ge=-180.0, le=180.0),
):
    weather = await fetch_open_meteo_weather(lat=lat, lon=lng)
    return {
        "lat": round(lat, 5),
        "lng": round(lng, 5),
        "meta": make_local_meta("live", confidence="high", data_source="open-meteo", satellites=["Open-Meteo"]).model_dump(),
        **weather,
    }


@router.get("/local/trend", response_model=TrendResponse)
def local_trend(
    lat: float = Query(..., ge=-90.0, le=90.0),
    lng: float = Query(..., ge=-180.0, le=180.0),
    r: float = Query(3.0),
    months: int = Query(12, ge=3, le=24),
    period: str = Query("summer"),
):
    from app.services.local_metrics import get_local_trend

    focus = _focus_or_400(lat, lng, r)
    start, end = resolve_period_dates(period, lat=focus.lat, lng=focus.lng)
    tr = get_local_trend(focus, months=months)
    return TrendResponse(
        meta=make_local_meta(
            period,
            period_start=start,
            period_end=end,
            confidence="medium" if tr.get("available") else "unavailable",
            satellites=["MODIS Terra", "Sentinel-2"] if tr.get("available") else [],
            data_source="modis+s2" if tr.get("available") else "none",
        ),
        city_id="local",
        available=bool(tr.get("available")),
        note=tr.get("note"),
        points=tr.get("points") or [],
    )


@router.post("/local/jobs")
async def start_local_job(
    lat: float = Query(..., ge=-90.0, le=90.0),
    lng: float = Query(..., ge=-180.0, le=180.0),
    r: float = Query(3.0),
    period: str = Query("summer"),
    name: str | None = Query(None),
):
    focus = _focus_or_400(lat, lng, r)
    units = build_units_geojson(focus, name)
    return create_local_job(focus, period, units)


@router.get("/local/jobs/{job_id}")
def local_job_status(job_id: str):
    job = get_local_job(job_id)
    if job is None:
        raise HTTPException(status_code=404, detail="Job not found")
    return job


@router.get("/local/unit-name")
async def local_unit_name(
    lat: float = Query(..., ge=-90.0, le=90.0),
    lng: float = Query(..., ge=-180.0, le=180.0),
):
    """Reverse-geocode a single H3 unit centroid with cache & short timeout."""
    info = await reverse_geocode(lat, lng)
    return {"name": info.get("name") if info else None}


@router.get("/local/scenes")
def local_scenes(
    lat: float = Query(..., ge=-90.0, le=90.0),
    lng: float = Query(..., ge=-180.0, le=180.0),
    r: float = Query(3.0),
    period: str = Query("last90"),
):
    from app.services.scene_service import list_clear_scenes

    focus = _focus_or_400(lat, lng, r)
    try:
        return list_clear_scenes(focus.lat, focus.lng, focus.radius_km, period)
    except Exception as exc:
        raise HTTPException(status_code=503, detail=f"Scene listing unavailable: {exc}")


@router.get("/local/scene-metrics")
def local_scene_metrics(
    lat: float = Query(..., ge=-90.0, le=90.0),
    lng: float = Query(..., ge=-180.0, le=180.0),
    r: float = Query(3.0),
    date: str = Query(..., pattern=r"^\d{4}-\d{2}-\d{2}$"),
    layer: Literal["ndvi", "lst"] = Query("ndvi"),
):
    import datetime
    from app.services.scene_service import get_single_date_metrics

    try:
        datetime.date.fromisoformat(date)
    except ValueError:
        raise HTTPException(status_code=422, detail="Invalid calendar date")

    focus = _focus_or_400(lat, lng, r)
    try:
        return get_single_date_metrics(focus.lat, focus.lng, focus.radius_km, date, layer)
    except Exception as exc:
        raise HTTPException(status_code=503, detail=f"Single-date metrics unavailable: {exc}")


class PriorityExplainRequest(BaseModel):
    zone: dict[str, Any]
    area_context: dict[str, Any] = Field(default_factory=dict)


class PriorityAskRequest(BaseModel):
    question: str
    zone: dict[str, Any]
    area_context: dict[str, Any] = Field(default_factory=dict)
    history: list[dict[str, str]] = Field(default_factory=list)


@router.post("/local/priority-zones/explain")
def local_priority_zone_explain(payload: PriorityExplainRequest):
    from app.services.ai_interpreter import explain_priority_zone

    return explain_priority_zone(payload.zone, payload.area_context)


@router.post("/local/priority-zones/ask")
def local_priority_zone_ask(payload: PriorityAskRequest):
    from app.services.ai_interpreter import ask_priority_zone_question

    return ask_priority_zone_question(
        payload.question,
        payload.zone,
        payload.area_context,
        payload.history,
    )


class CoolingRecommendationsRequest(BaseModel):
    lat: float = Field(..., ge=-90.0, le=90.0)
    lng: float = Field(..., ge=-180.0, le=180.0)
    r: float = 3.0
    period: str = "summer"
    name: str | None = None
    zone: dict[str, Any] | None = None


async def _run_cooling_recommendations(
    lat: float,
    lng: float,
    r: float,
    period: str,
    name: str | None,
    zone: dict[str, Any] | None,
):
    from app.services.cooling_engine import generate_cooling_recommendations

    focus = _focus_or_400(lat, lng, r)
    resolved_name = name.strip() if name and name.strip() else None
    if not resolved_name:
        try:
            resolved_name = await asyncio.wait_for(_focus_name(focus.lat, focus.lng, None), timeout=2.0)
        except (HTTPException, asyncio.TimeoutError):
            resolved_name = None

    weather: dict[str, Any] | None = None
    try:
        w = await asyncio.wait_for(fetch_open_meteo_weather(focus.lat, focus.lng), timeout=2.5)
        if not w.get("unavailable"):
            weather = w
    except Exception:
        weather = None

    result = await run_in_threadpool(
        generate_cooling_recommendations,
        focus=focus,
        period=period,
        place_name=resolved_name,
        zone=zone,
        weather=weather,
    )
    return result.model_dump()


@router.post("/local/cooling-recommendations")
async def local_cooling_recommendations_post(payload: CoolingRecommendationsRequest):
    return await _run_cooling_recommendations(
        lat=payload.lat,
        lng=payload.lng,
        r=payload.r,
        period=payload.period,
        name=payload.name,
        zone=payload.zone,
    )


@router.get("/local/cooling-recommendations")
async def local_cooling_recommendations_get(
    lat: float = Query(..., ge=-90.0, le=90.0),
    lng: float = Query(..., ge=-180.0, le=180.0),
    r: float = Query(3.0),
    period: str = Query("summer"),
    name: str | None = Query(None),
):
    return await _run_cooling_recommendations(
        lat=lat,
        lng=lng,
        r=r,
        period=period,
        name=name,
        zone=None,
    )


@router.post("/local/tree-recommendations")
async def local_tree_recommendations_post(payload: CoolingRecommendationsRequest):
    from app.services.tree_recommender import generate_tree_recommendations

    focus = _focus_or_400(payload.lat, payload.lng, payload.r)
    resolved_name = payload.name.strip() if payload.name and payload.name.strip() else None
    if not resolved_name:
        try:
            resolved_name = await asyncio.wait_for(_focus_name(focus.lat, focus.lng, None), timeout=2.0)
        except (HTTPException, asyncio.TimeoutError):
            resolved_name = None
    res = await run_in_threadpool(
        generate_tree_recommendations,
        focus=focus,
        period=payload.period,
        place_name=resolved_name,
        zone=payload.zone,
    )
    return res.model_dump()


@router.get("/local/tree-recommendations")
async def local_tree_recommendations_get(
    lat: float = Query(..., ge=-90.0, le=90.0),
    lng: float = Query(..., ge=-180.0, le=180.0),
    r: float = Query(3.0),
    period: str = Query("summer"),
    name: str | None = Query(None),
):
    from app.services.tree_recommender import generate_tree_recommendations

    focus = _focus_or_400(lat, lng, r)
    resolved_name = name.strip() if name and name.strip() else None
    res = await run_in_threadpool(
        generate_tree_recommendations,
        focus=focus,
        period=period,
        place_name=resolved_name,
        zone=None,
    )
    return res.model_dump()
