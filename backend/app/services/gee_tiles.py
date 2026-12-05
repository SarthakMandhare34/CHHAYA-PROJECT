import asyncio
import hashlib
import json
import logging
import math
import threading
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

timing_logger = logging.getLogger("app.timing")
logger = logging.getLogger(__name__)

import ee
import httpx
from cachetools import TTLCache
from fastapi import HTTPException
from shapely.geometry import Point, shape
from sqlalchemy.orm import Session

from app.db.models import City, Run, Ward, WardMetric
from app.pipeline.gee_client import (
    build_landsat_lst_with_meta,
    build_modis_lst_composite,
    build_s2_ndvi_with_meta,
    init_ee,
    mask_landsat_lst,
    with_retry,
)
from app.pipeline.layer_registry import (
    LAYER_REGISTRY,
    WORLDCOVER_CLASSES,
    classify_ndvi_detail,
    resolve_period_dates,
)
from app.services.cog_service import (
    build_cog_sync,
    cog_paths,
    get_cog_meta,
    get_cog_status,
    make_bbox_hash,
    render_cog_tile,
    query_cog_point,
)
from app.services.tile_cache import sanitize_key, tile_cache_manager

BOUNDARIES_DIR = Path(__file__).resolve().parents[2] / "data" / "boundaries"
MAX_AOI_AREA_KM2 = 3600.0  # 60 km x 60 km

# Cache map IDs & descriptors for 25 minutes (shorter than GEE's 30-min token lifetime)
_tile_cache: TTLCache = TTLCache(maxsize=128, ttl=1500)
_stale_tile_cache: dict[str, dict[str, Any]] = {}
_upstream_gee_urls: TTLCache = TTLCache(maxsize=256, ttl=1500)
_upstream_meta: dict[str, dict[str, Any]] = {}
_point_cache: TTLCache = TTLCache(maxsize=2048, ttl=1800)

_ward_geom_lock = threading.Lock()
_ward_geom_cache: list[tuple[str, str, str, Any]] | None = None  # (ward_id, city_id, name, shapely_geom)

_shared_http_client: httpx.AsyncClient | None = None
_cog_build_tasks: dict[str, asyncio.Task] = {}


def _get_http_client() -> httpx.AsyncClient:
    global _shared_http_client
    if _shared_http_client is None or _shared_http_client.is_closed:
        _shared_http_client = httpx.AsyncClient(
            timeout=25.0,
            limits=httpx.Limits(max_connections=32, max_keepalive_connections=16),
        )
    return _shared_http_client


def _point_bucket_key(lat: float, lng: float, period: str, layers: str) -> str:
    # ~30m integer grid bucket (0.00027 deg lat ~= 30m)
    iy = round(lat / 0.00027)
    lat_q = iy * 0.00027
    lon_step = 0.00027 / max(0.2, math.cos(math.radians(lat_q)))
    ix = round(lng / lon_step)
    return f"{iy}:{ix}:{period.lower()}:{layers}"


def build_aoi_from_params(
    bbox: str | None = None,
    lat: float | None = None,
    lng: float | None = None,
    radius_km: float = 15.0,
) -> tuple[ee.Geometry, list[float], float, str]:
    """Build buffered AOI, validate max area (<= 3600 km2), and return (geom, bounds, area_km2, aoi_hash)."""
    if bbox:
        parts = [float(x.strip()) for x in bbox.split(",")]
        if len(parts) != 4:
            raise HTTPException(status_code=400, detail="bbox must be minx,miny,maxx,maxy")
        minx, miny, maxx, maxy = parts
    elif lat is not None and lng is not None:
        r = max(1.0, min(10.0, radius_km))
        dlat = r / 111.0
        dlon = r / (111.0 * max(0.1, math.cos(math.radians(lat))))
        minx, miny, maxx, maxy = lng - dlon, lat - dlat, lng + dlon, lat + dlat
    else:
        raise HTTPException(status_code=400, detail="Provide either bbox or lat/lng")

    mid_lat = (miny + maxy) / 2.0
    width_km = abs(maxx - minx) * 111.0 * max(0.1, math.cos(math.radians(mid_lat)))
    height_km = abs(maxy - miny) * 111.0
    area_km2 = round(width_km * height_km, 1)
    if area_km2 > MAX_AOI_AREA_KM2:
        raise HTTPException(
            status_code=400,
            detail=f"Selected area ({area_km2:.0f} km²) exceeds the {MAX_AOI_AREA_KM2:.0f} km² limit. Please zoom in or choose a smaller area.",
        )

    init_ee()
    raw_geom = ee.Geometry.Rectangle([minx, miny, maxx, maxy])
    aoi = raw_geom.buffer(1000).bounds()
    bounds = [round(minx, 4), round(miny, 4), round(maxx, 4), round(maxy, 4)]
    aoi_hash = hashlib.sha256(json.dumps(bounds).encode("utf-8")).hexdigest()[:16]
    return aoi, bounds, area_km2, aoi_hash


def compute_s2_ndvi_image(aoi: ee.Geometry, start_date: str, end_date: str) -> tuple[ee.Image, int, str]:
    """Build cloud- and water-masked Sentinel-2 NDVI median composite (selecting minimal bands)."""
    init_ee()
    composite, count, _ = build_s2_ndvi_with_meta(aoi, start_date, end_date)
    if count == 0:
        raise HTTPException(status_code=404, detail="No cloud-free Sentinel-2 imagery found for this area and period.")
    conf = "high" if count >= 3 else ("medium" if count >= 1 else "estimated")
    return composite.clip(aoi), count, conf


def resolve_place_context(
    db: Session,
    lat: float,
    lon: float,
    city_id: str | None = None,
    radius_km: float | None = None,
) -> tuple[str, list[float]]:
    """Map coordinates to a snapped cache key and bbox. Official cities only if flagged."""
    from app.config import get_settings
    from app.services.geo_focus import circle_bbox, resolve_focus

    settings = get_settings()
    if city_id and settings.enable_official_wards:
        city = db.get(City, city_id)
        if city and city.bbox:
            return sanitize_key(city.id), [float(x) for x in city.bbox]

    focus = resolve_focus(lat, lon, radius_km)
    bbox = circle_bbox(focus.snapped_lat, focus.snapped_lng, focus.radius_km)
    return sanitize_key(focus.cache_key), bbox


def _compute_gee_map_url(
    place_key: str,
    period: str,
    layer: str,
    bbox: list[float],
    year: int | None = None,
) -> dict[str, Any]:
    """Generate and cache a server-side palette GEE getMapId descriptor (Option 3 optimized)."""
    init_ee()
    start_date, end_date = resolve_period_dates(period, year)
    pad = 0.08
    aoi = ee.Geometry.Rectangle([bbox[0] - pad, bbox[1] - pad, bbox[2] + pad, bbox[3] + pad])
    layer_cfg = LAYER_REGISTRY[layer]
    vis = layer_cfg["vis"]

    if layer == "ndvi":
        img, scene_count, latest_date = build_s2_ndvi_with_meta(aoi, start_date, end_date)
        data_source = "Sentinel-2"
    else:
        if period == "monsoon":
            img = build_modis_lst_composite(aoi, start_date, end_date)
            scene_count, latest_date, data_source = 0, end_date, "MODIS"
        else:
            img, scene_count, latest_date = build_landsat_lst_with_meta(aoi, start_date, end_date)
            data_source = "Landsat 8/9"

    # Style regionally without clipping to a tiny square so the layer spans the full viewport like GEE
    styled = img.visualize(min=vis["min"], max=vis["max"], palette=vis["palette"])
    map_id = with_retry(lambda: styled.getMapId({}))
    upstream_tpl = map_id["tile_fetcher"].url_format
    conf = "high" if scene_count >= 3 else ("medium" if scene_count >= 1 else "estimated")
    info = {
        "upstream_url": upstream_tpl,
        "bounds": bbox,
        "image_dates": {"start": start_date, "end": end_date},
        "image_date": latest_date or end_date,
        "scene_count": scene_count,
        "confidence": conf,
        "data_source": data_source,
        "expires_at": (datetime.now(timezone.utc) + timedelta(minutes=25)).isoformat(),
    }
    ukey = f"{place_key}:{period}:{layer}"
    _upstream_gee_urls[ukey] = info
    _upstream_meta[ukey] = info
    return info


def _schedule_cog_and_prewarm(place_key: str, period: str, bbox: list[float]) -> None:
    """Kick off background COG build + z8-12 prewarm without blocking HTTP responses (works from sync or async)."""
    bkey = f"{place_key}:{period}"

    def _run_sync_job() -> None:
        try:
            meta = build_cog_sync(place_key, period, bbox)
            if meta.get("status") == "ready":
                async def _prewarm_both() -> None:
                    for lyr in ("ndvi", "lst"):
                        await tile_cache_manager.prewarm_bbox(
                            place_key=place_key,
                            period=period,
                            layer=lyr,
                            bbox=bbox,
                            tile_size=512,
                            fmt="webp",
                            render_fn=lambda z, x, y, l=lyr: _render_cog_async(place_key, period, l, z, x, y, 512, "webp"),
                            min_zoom=8,
                            max_zoom=12,
                            concurrency=6,
                        )
                asyncio.run(_prewarm_both())
        except Exception as exc:
            logger.warning("Background COG+prewarm failed for %s: %s", bkey, exc)
        finally:
            _cog_build_tasks.pop(bkey, None)

    try:
        loop = asyncio.get_running_loop()
    except RuntimeError:
        existing = _cog_build_tasks.get(bkey)
        if existing is not None:
            return
        t = threading.Thread(target=_run_sync_job, daemon=True, name=f"cog-build-{bkey}")
        _cog_build_tasks[bkey] = t  # type: ignore[assignment]
        t.start()
        return

    existing = _cog_build_tasks.get(bkey)
    if existing is not None and (not hasattr(existing, "done") or not existing.done()):
        return

    async def _job() -> None:
        try:
            meta = await asyncio.to_thread(build_cog_sync, place_key, period, bbox)
            if meta.get("status") == "ready":
                for lyr in ("ndvi", "lst"):
                    await tile_cache_manager.prewarm_bbox(
                        place_key=place_key,
                        period=period,
                        layer=lyr,
                        bbox=bbox,
                        tile_size=512,
                        fmt="webp",
                        render_fn=lambda z, x, y, l=lyr: _render_cog_async(place_key, period, l, z, x, y, 512, "webp"),
                        min_zoom=8,
                        max_zoom=12,
                        concurrency=6,
                    )
        except Exception as exc:
            logger.warning("Background COG+prewarm failed for %s: %s", bkey, exc)
        finally:
            _cog_build_tasks.pop(bkey, None)

    _cog_build_tasks[bkey] = loop.create_task(_job())


def _schedule_prewarm_cog_only(place_key: str, period: str, layer: str, bbox: list[float], tile_size: int = 512, fmt: str = "webp") -> None:
    if tile_cache_manager.is_prewarmed(place_key, period, layer, tile_size, fmt):
        return
    try:
        loop = asyncio.get_running_loop()
    except RuntimeError:
        return
    loop.create_task(
        tile_cache_manager.prewarm_bbox(
            place_key=place_key,
            period=period,
            layer=layer,
            bbox=bbox,
            tile_size=tile_size,
            fmt=fmt,
            render_fn=lambda z, x, y: _render_cog_async(place_key, period, layer, z, x, y, tile_size, fmt),
            min_zoom=8,
            max_zoom=12,
            concurrency=6,
        )
    )


async def _render_cog_async(
    place_key: str,
    period: str,
    layer: str,
    z: int,
    x: int,
    y: int,
    tile_size: int,
    fmt: str,
) -> tuple[bytes, str] | None:
    data = await asyncio.to_thread(render_cog_tile, place_key, period, layer, z, x, y, tile_size, fmt)
    if data is None:
        return None
    return data, "cog_titiler"


def get_layer_tile_descriptor(
    db: Session,
    lat: float,
    lon: float,
    season: str = "summer",
    layer: str = "lst",
    city_id: str | None = None,
    base_url: str = "",
    radius_km: float | None = None,
) -> dict[str, Any]:
    """Return cached-proxy or COG/TiTiler tile template and visualization metadata."""
    period = sanitize_key(season)
    lyr = "ndvi" if layer.lower() == "ndvi" else "lst"
    place_key, bbox = resolve_place_context(db, lat, lon, city_id=city_id, radius_km=radius_km)
    _upstream_meta[f"{place_key}:{period}:bbox"] = {"bbox": bbox}

    layer_cfg = LAYER_REGISTRY[lyr]
    vis = layer_cfg["vis"]
    legend = layer_cfg["legend"]
    prefix = base_url.rstrip("/")

    cog_state = get_cog_status(place_key, period)
    if cog_state == "ready":
        meta = get_cog_meta(place_key, period) or {}
        tile_size = 256
        fmt = "webp"
        tile_url = f"{prefix}/api/v1/tiles/{place_key}/{period}/{lyr}/{{z}}/{{x}}/{{y}}?tile_size={tile_size}&fmt={fmt}"
        _schedule_prewarm_cog_only(place_key, period, lyr, bbox, tile_size=tile_size, fmt=fmt)
        return {
            "tile_url": tile_url,
            "place_key": place_key,
            "layer": lyr,
            "season": period,
            "tile_size": tile_size,
            "format": fmt,
            "cog_status": "ready",
            "source_mode": "cog_titiler",
            "bounds": meta.get("bounds", bbox),
            "min": vis["min"],
            "max": vis["max"],
            "palette": vis["palette"],
            "legend": legend,
            "image_dates": {"start": meta.get("start_date"), "end": meta.get("end_date")},
            "image_date": meta.get("lst_image_date") if lyr == "lst" else meta.get("image_date"),
            "scene_count": meta.get("landsat_scene_count") if lyr == "lst" else meta.get("s2_scene_count"),
            "confidence": meta.get("confidence", "high"),
            "data_source": "Sentinel-2" if lyr == "ndvi" else meta.get("lst_source", "Landsat 8/9"),
            "expires_at": (datetime.now(timezone.utc) + timedelta(hours=12)).isoformat(),
        }

    # COG is missing or preparing: kick off background COG build + z8-12 prewarm, serve cached GEE proxy
    _schedule_cog_and_prewarm(place_key, period, bbox)

    ukey = f"{place_key}:{period}:{lyr}"
    info = _upstream_gee_urls.get(ukey)
    if info is None:
        try:
            info = _compute_gee_map_url(place_key, period, lyr, bbox)
        except HTTPException:
            raise
        except Exception as exc:
            raise HTTPException(status_code=503, detail=f"Earth Engine tile error: {exc}")

    tile_size = 256
    fmt = "png"
    tile_url = f"{prefix}/api/v1/tiles/{place_key}/{period}/{lyr}/{{z}}/{{x}}/{{y}}?tile_size={tile_size}&fmt={fmt}"
    return {
        "tile_url": tile_url,
        "place_key": place_key,
        "layer": lyr,
        "season": period,
        "tile_size": tile_size,
        "format": fmt,
        "cog_status": "preparing",
        "source_mode": "gee_proxy",
        "bounds": bbox,
        "min": vis["min"],
        "max": vis["max"],
        "palette": vis["palette"],
        "legend": legend,
        "image_dates": info["image_dates"],
        "image_date": info["image_date"],
        "scene_count": info["scene_count"],
        "confidence": info["confidence"],
        "data_source": info["data_source"],
        "expires_at": info["expires_at"],
    }


async def serve_cached_tile(
    db: Session,
    place_key: str,
    period: str,
    layer: str,
    z: int,
    x: int,
    y: int,
    tile_size: int = 512,
    fmt: str = "webp",
) -> tuple[bytes, str, str, str, str]:
    """Serve a raster tile from memory/disk cache, local COG (TiTiler/rio-tiler), or GEE proxy."""
    t0 = time.perf_counter()
    pkey = sanitize_key(place_key)
    per = sanitize_key(period)
    lyr = "ndvi" if layer.lower() == "ndvi" else "lst"
    tsize = 512 if tile_size >= 512 else 256
    out_fmt = "webp" if fmt.lower() == "webp" else "png"
    media_type = "image/webp" if out_fmt == "webp" else "image/png"

    tif_path, meta_path = cog_paths(pkey, per)
    cog_ready = tif_path.exists() and meta_path.exists()
    min_mtime = tif_path.stat().st_mtime if cog_ready else 0.0

    # 1. Check L1 Memory / L2 Disk cache
    cached = tile_cache_manager.get_cached(pkey, per, lyr, tsize, out_fmt, z, x, y, min_mtime=min_mtime)
    if cached is not None:
        data, etag, cache_status, src_mode = cached
        latency_ms = round((time.perf_counter() - t0) * 1000.0, 2)
        tile_cache_manager.metrics.record(cache_status, latency_ms)
        return data, etag, cache_status, src_mode, media_type

    # 2. Single-flight deduplication per exact tile key
    lock_key = f"{pkey}:{per}:{lyr}:s{tsize}:{out_fmt}:{z}:{x}:{y}"
    lock = await tile_cache_manager.get_inflight_lock(lock_key)
    async with lock:
        cached = tile_cache_manager.get_cached(pkey, per, lyr, tsize, out_fmt, z, x, y, min_mtime=min_mtime)
        if cached is not None:
            data, etag, cache_status, src_mode = cached
            latency_ms = round((time.perf_counter() - t0) * 1000.0, 2)
            tile_cache_manager.metrics.record(cache_status, latency_ms)
            timing_logger.info(json.dumps({
                "endpoint": "serve_cached_tile",
                "tile": f"{pkey}/{per}/{lyr}/{z}/{x}/{y}",
                "cache_status": cache_status,
                "source": src_mode,
                "total_ms": latency_ms,
            }))
            return data, etag, cache_status, src_mode, media_type

        # 3a. Serve from local Cloud Optimized GeoTIFF via rio-tiler / TiTiler core
        if cog_ready:
            data = await asyncio.to_thread(render_cog_tile, pkey, per, lyr, z, x, y, tsize, out_fmt, True)
            if data is not None:
                etag = tile_cache_manager.put_cached(pkey, per, lyr, tsize, out_fmt, z, x, y, data, "cog_titiler")
                latency_ms = round((time.perf_counter() - t0) * 1000.0, 2)
                tile_cache_manager.metrics.record("MISS-COG", latency_ms)
                timing_logger.info(json.dumps({
                    "endpoint": "serve_cached_tile",
                    "tile": f"{pkey}/{per}/{lyr}/{z}/{x}/{y}",
                    "cache_status": "MISS-COG",
                    "source": "cog_titiler",
                    "total_ms": latency_ms,
                }))
                return data, etag, "MISS-COG", "cog_titiler", media_type

        # 3b. Fallback: fetch from Earth Engine upstream URL and store in disk + memory cache
        ukey = f"{pkey}:{per}:{lyr}"
        info = _upstream_gee_urls.get(ukey)
        if info is None:
            bbox_entry = _upstream_meta.get(f"{pkey}:{per}:bbox")
            bbox = bbox_entry["bbox"] if bbox_entry else None
            if bbox is None:
                city = db.query(City).filter(City.id.ilike(pkey)).first()
                bbox = [float(v) for v in city.bbox] if city and city.bbox else [72.775, 18.89, 72.99, 19.27]
            info = await asyncio.to_thread(_compute_gee_map_url, pkey, per, lyr, bbox)

        upstream_tile_url = info["upstream_url"].format(x=x, y=y, z=z)
        client = _get_http_client()
        resp = await client.get(upstream_tile_url)
        if resp.status_code in (401, 403, 404):
            # Token may have rotated; refresh map_id once
            bbox = info["bounds"]
            info = await asyncio.to_thread(_compute_gee_map_url, pkey, per, lyr, bbox)
            resp = await client.get(info["upstream_url"].format(x=x, y=y, z=z))

        if resp.status_code != 200:
            tile_cache_manager.metrics.record("ERROR", round((time.perf_counter() - t0) * 1000.0, 2))
            raise HTTPException(status_code=502, detail=f"Upstream Earth Engine tile returned {resp.status_code}")

        data = resp.content
        etag = tile_cache_manager.put_cached(pkey, per, lyr, tsize, "png", z, x, y, data, "gee_proxy")
        latency_ms = round((time.perf_counter() - t0) * 1000.0, 2)
        tile_cache_manager.metrics.record("MISS-GEE", latency_ms)
        timing_logger.info(json.dumps({
            "endpoint": "serve_cached_tile",
            "tile": f"{pkey}/{per}/{lyr}/{z}/{x}/{y}",
            "cache_status": "MISS-GEE",
            "source": "gee_proxy",
            "upstream_url_domain": "earthengine.googleapis.com",
            "total_ms": latency_ms,
        }))
        return data, etag, "MISS-GEE", "gee_proxy", "image/png"


def get_ndvi_tile_payload(
    bbox: str | None = None,
    lat: float | None = None,
    lng: float | None = None,
    radius_km: float = 15.0,
    period: str = "season",
    year: int | None = None,
) -> dict[str, Any]:
    start_date, end_date = resolve_period_dates(period, year)
    aoi, bounds, area_km2, aoi_hash = build_aoi_from_params(bbox=bbox, lat=lat, lng=lng, radius_km=radius_km)
    cache_key = f"ndvi:{aoi_hash}:{start_date}:{end_date}"

    if cache_key in _tile_cache:
        return _tile_cache[cache_key]

    layer_cfg = LAYER_REGISTRY["ndvi"]
    try:
        img, scene_count, conf = compute_s2_ndvi_image(aoi, start_date, end_date)
        map_id = with_retry(lambda: img.getMapId(layer_cfg["vis"]))
        payload = {
            "tile_url": map_id["tile_fetcher"].url_format,
            "expires_at": (datetime.now(timezone.utc) + timedelta(minutes=25)).isoformat(),
            "bounds": bounds,
            "vis": layer_cfg["vis"],
            "legend": layer_cfg["legend"],
            "image_dates": {"start": start_date, "end": end_date},
            "scene_count": scene_count,
            "confidence": conf,
            "data_source": "Sentinel-2",
            "aoi_hash": aoi_hash,
            "area_km2": area_km2,
            "stale": False,
        }
        _tile_cache[cache_key] = payload
        _stale_tile_cache[cache_key] = payload
        return payload
    except HTTPException:
        raise
    except Exception as exc:
        if cache_key in _stale_tile_cache:
            stale = dict(_stale_tile_cache[cache_key])
            stale["stale"] = True
            return stale
        raise HTTPException(status_code=503, detail=f"Earth Engine tile error: {exc}")


def classify_ndvi(val: float) -> str:
    label, _ = classify_ndvi_detail(val)
    return label


def sample_point_ndvi(lat: float, lng: float, period: str = "season", year: int | None = None) -> dict[str, Any]:
    start_date, end_date = resolve_period_dates(period, year)
    init_ee()
    pt = ee.Geometry.Point([lng, lat])
    aoi = pt.buffer(500).bounds()
    img, scene_count, conf = compute_s2_ndvi_image(aoi, start_date, end_date)
    res = with_retry(lambda: img.reduceRegion(ee.Reducer.first(), pt, 10).getInfo())
    val = res.get("NDVI") if res else None
    if val is None:
        return {"lat": lat, "lng": lng, "ndvi": None, "label": "Water or no data", "confidence": conf, "data_source": "Sentinel-2"}
    ndvi_val = round(float(val), 3)
    return {
        "lat": lat,
        "lng": lng,
        "ndvi": ndvi_val,
        "label": classify_ndvi(ndvi_val),
        "scene_count": scene_count,
        "confidence": conf,
        "data_source": "Sentinel-2",
    }


def sample_point_environment(lat: float, lng: float, period: str = "summer", year: int | None = None) -> dict[str, Any]:
    """Combined Sentinel-2 NDVI + Landsat/MODIS LST + ESA WorldCover point inspector in 1 batched GEE call."""
    start_date, end_date = resolve_period_dates(period, year)
    init_ee()
    pt = ee.Geometry.Point([lng, lat])
    aoi = pt.buffer(1000).bounds()

    def _mask_s2_scl(image: ee.Image) -> ee.Image:
        scl = image.select("SCL")
        clear = (
            scl.neq(0)
            .And(scl.neq(1))
            .And(scl.neq(3))
            .And(scl.neq(6))
            .And(scl.neq(8))
            .And(scl.neq(9))
            .And(scl.neq(10))
            .And(scl.neq(11))
        )
        return image.normalizedDifference(["B8", "B4"]).rename("NDVI").updateMask(clear)

    s2_col = (
        ee.ImageCollection("COPERNICUS/S2_SR_HARMONIZED")
        .filterBounds(pt)
        .filterDate(start_date, end_date)
        .filter(ee.Filter.lt("CLOUDY_PIXEL_PERCENTAGE", 60))
        .select(["B4", "B8", "SCL"])
        .map(_mask_s2_scl)
    )
    ndvi_img = s2_col.median().select("NDVI")

    if period.lower() == "monsoon":
        lst_img = build_modis_lst_composite(aoi, start_date, end_date)
        lst_scale, lst_source = 1000, "MODIS"
    else:
        ls_col = (
            ee.ImageCollection("LANDSAT/LC08/C02/T1_L2")
            .merge(ee.ImageCollection("LANDSAT/LC09/C02/T1_L2"))
            .filterBounds(pt)
            .filterDate(start_date, end_date)
            .filter(ee.Filter.lt("CLOUD_COVER", 60))
            .map(mask_landsat_lst)
        )
        lst_img = ls_col.median().select("LST_C")
        lst_scale, lst_source = 30, "Landsat 8/9"

    wc_img = ee.ImageCollection("ESA/WorldCover/v200").first().select("Map")
    combined_10m = ndvi_img.toFloat().rename("NDVI").addBands(wc_img.toFloat().rename("LC"))

    batched = ee.Dictionary(
        {
            "r10": combined_10m.reduceRegion(ee.Reducer.first(), pt, 10),
            "rlst": lst_img.reduceRegion(ee.Reducer.first(), pt, lst_scale),
            "s2_cnt": s2_col.size(),
        }
    )
    info = with_retry(lambda: batched.getInfo()) or {}
    res_10m = info.get("r10") or {}
    lst_res = info.get("rlst") or {}
    s2_count = int(info.get("s2_cnt") or 0)
    conf = "high" if s2_count >= 3 else ("medium" if s2_count >= 1 else "estimated")
    s2_latest, lst_latest = end_date, end_date

    raw_ndvi = res_10m.get("NDVI")
    raw_lc = res_10m.get("LC")
    raw_lst = lst_res.get("LST_C")

    ndvi_val = round(float(raw_ndvi), 3) if raw_ndvi is not None else None
    lc_code = int(round(float(raw_lc))) if raw_lc is not None else None
    lst_val = round(float(raw_lst), 1) if raw_lst is not None else None
    land_cover = WORLDCOVER_CLASSES.get(lc_code) if lc_code is not None else None
    ndvi_class, ndvi_color = classify_ndvi_detail(ndvi_val, lc_code)
    no_data = ndvi_val is None
    no_data_reason = ("water" if lc_code == 80 else "cloud_masked") if no_data else None

    return {
        "lat": round(lat, 6),
        "lng": round(lng, 6),
        "ndvi": ndvi_val,
        "label": ndvi_class,
        "ndvi_class": ndvi_class,
        "ndvi_color": ndvi_color,
        "lst_celsius": lst_val,
        "lst_source": lst_source if lst_val is not None else None,
        "land_cover": land_cover,
        "land_cover_code": lc_code,
        "satellite": "Sentinel-2",
        "image_date": s2_latest or end_date,
        "lst_image_date": lst_latest or end_date,
        "image_dates": {"start": start_date, "end": end_date},
        "scene_count": s2_count,
        "confidence": conf,
        "data_source": "Sentinel-2",
        "no_data": no_data,
        "no_data_reason": no_data_reason,
        "source_mode": "gee_fallback",
    }


def _get_ward_geometries(db: Session) -> list[tuple[str, str, str, Any]]:
    global _ward_geom_cache
    with _ward_geom_lock:
        if _ward_geom_cache is not None:
            return _ward_geom_cache
        loaded: list[tuple[str, str, str, Any]] = []
        for w in db.query(Ward).all():
            if w.geometry:
                try:
                    loaded.append((w.id, w.city_id, w.name, shape(w.geometry)))
                except Exception:
                    continue
        _ward_geom_cache = loaded
        return loaded


def lookup_ward_for_point(db: Session, lat: float, lng: float, period: str = "summer") -> dict[str, Any] | None:
    """Return containing ward metadata, mean NDVI, tree cover, and priority rank if point lies in a ward."""
    pt = Point(lng, lat)
    matched: tuple[str, str, str] | None = None
    for wid, cid, name, geom in _get_ward_geometries(db):
        if geom.contains(pt) or geom.intersects(pt):
            matched = (wid, cid, name)
            break
    if not matched:
        return None

    wid, cid, name = matched
    run = (
        db.query(Run)
        .filter(Run.city_id == cid, Run.season == period.lower(), Run.status == "success")
        .order_by(Run.created_at.desc())
        .first()
    )
    if not run:
        run = (
            db.query(Run)
            .filter(Run.city_id == cid, Run.status == "success")
            .order_by(Run.created_at.desc())
            .first()
        )
    if not run:
        return {"id": wid, "city": cid, "name": name, "unit_type": "ward_boundary"}

    metrics = (
        db.query(WardMetric)
        .filter(WardMetric.run_id == run.id)
        .order_by(WardMetric.priority_score.desc(), WardMetric.lst_mean.desc())
        .all()
    )
    total = len(metrics)
    for idx, m in enumerate(metrics, start=1):
        if m.ward_id == wid:
            return {
                "id": wid,
                "city": cid,
                "name": name,
                "mean_ndvi": round(m.ndvi_mean, 2),
                "lst_celsius": round(m.lst_mean, 1),
                "tree_cover_pct": round(m.tree_cover_pct, 1),
                "priority_score": round(m.priority_score, 1),
                "rank": idx,
                "total_units": total,
                "unit_type": "ward_boundary",
            }
    return {"id": wid, "city": cid, "name": name, "unit_type": "ward_boundary"}


def inspect_point_fast(
    db: Session,
    lat: float,
    lng: float,
    period: str = "summer",
    layers: str = "ndvi,lst",
    place_key: str | None = None,
    include_official_wards: bool = True,
) -> dict[str, Any]:
    """Fast point inspector: ~30m cache -> local COG (TiTiler/rio-tiler) -> GEE fallback."""
    t0 = time.perf_counter()
    per = sanitize_key(period)
    pkey = sanitize_key(place_key) if place_key else None
    ward_info = lookup_ward_for_point(db, lat, lng, period=per) if include_official_wards else None
    if not pkey and ward_info and ward_info.get("city"):
        pkey = sanitize_key(ward_info["city"])

    bkey = _point_bucket_key(lat, lng, per, layers)
    disk_cache = Path(__file__).resolve().parents[2] / "data" / "local_cache" / "point_cache" / f"{bkey.replace(':', '_')}.json"
    cached = _point_cache.get(bkey)
    if cached is None and disk_cache.exists():
        try:
            cached = json.loads(disk_cache.read_text(encoding="utf-8"))
            _point_cache[bkey] = cached
        except Exception:
            cached = None
    if cached is not None:
        return {
            **cached,
            "lat": round(lat, 6),
            "lng": round(lng, 6),
            "ward": ward_info,
            "cached": True,
            "latency_ms": round((time.perf_counter() - t0) * 1000.0, 2),
        }

    # 1. Try local COG through rio-tiler / TiTiler core
    cog_res = query_cog_point(lat, lng, per, place_key=pkey)
    if cog_res is not None:
        _point_cache[bkey] = cog_res
        try:
            disk_cache.parent.mkdir(parents=True, exist_ok=True)
            disk_cache.write_text(json.dumps(cog_res), encoding="utf-8")
        except Exception:
            pass
        return {
            **cog_res,
            "ward": ward_info,
            "cached": False,
            "latency_ms": round((time.perf_counter() - t0) * 1000.0, 2),
        }

    # 2. Earth Engine fallback
    gee_res = sample_point_environment(lat, lng, period=per)
    _point_cache[bkey] = gee_res
    try:
        disk_cache.parent.mkdir(parents=True, exist_ok=True)
        disk_cache.write_text(json.dumps(gee_res), encoding="utf-8")
    except Exception:
        pass
    return {
        **gee_res,
        "ward": ward_info,
        "cached": False,
        "latency_ms": round((time.perf_counter() - t0) * 1000.0, 2),
    }
