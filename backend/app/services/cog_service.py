import atexit
import hashlib
import io
import json
import logging
import math
import os
import threading
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

# Configure GDAL once at module import so per-tile calls avoid Env() setup overhead
os.environ.setdefault("GDAL_DISABLE_READDIR_ON_OPEN", "EMPTY_DIR")
os.environ.setdefault("VSI_CACHE", "TRUE")
os.environ.setdefault("GDAL_CACHEMAX", "128")

import ee
import httpx
import numpy as np
import rasterio
from PIL import Image
from pyproj import Transformer
from rasterio.enums import Resampling
from rasterio.shutil import copy as rio_copy
from rio_tiler.errors import PointOutsideBounds, TileOutsideBounds
from rio_tiler.io import Reader

from app.pipeline.gee_client import (
    build_landsat_lst_with_meta,
    build_modis_lst_composite,
    build_s2_ndvi_with_meta,
    init_ee,
)
from app.seasons import resolve_period_dates
from app.pipeline.layer_registry import (
    LAYER_REGISTRY,
    WORLDCOVER_CLASSES,
    classify_ndvi_detail,
)
from app.services.tile_cache import sanitize_key, tile_cache_manager

logger = logging.getLogger(__name__)

COGS_DIR = Path(__file__).resolve().parents[2] / "data" / "cogs"
COGS_DIR.mkdir(parents=True, exist_ok=True)

_build_guard = threading.Lock()
_building_keys: set[str] = set()
_failed_keys: dict[str, str] = {}

_EMPTY_TILE_CACHE: dict[tuple[int, str], bytes] = {}
_thread_readers = threading.local()
_all_readers_lock = threading.Lock()
_all_readers: list[Reader] = []
_point_array_lock = threading.Lock()
_point_array_cache: dict[str, tuple[float, np.ndarray, Any, Transformer, int, int]] = {}


@atexit.register
def _close_cached_readers() -> None:
    with _all_readers_lock:
        for rdr in _all_readers:
            try:
                rdr.close()
            except Exception:
                pass
        _all_readers.clear()


def _get_thread_reader(tif_path: Path) -> Reader:
    """Reuse an open rio-tiler Reader per worker thread to avoid reopening GDAL handles per tile."""
    cache: dict[str, tuple[float, Reader]] | None = getattr(_thread_readers, "readers", None)
    if cache is None:
        cache = {}
        _thread_readers.readers = cache
    key = str(tif_path)
    mtime = tif_path.stat().st_mtime
    existing = cache.get(key)
    if existing is not None and existing[0] == mtime:
        return existing[1]
    if existing is not None:
        try:
            existing[1].close()
        except Exception:
            pass
    reader = Reader(key)
    with _all_readers_lock:
        _all_readers.append(reader)
    cache[key] = (mtime, reader)
    return reader


def _get_point_array(tif_path: Path) -> tuple[np.ndarray, Any, Transformer, int, int] | None:
    """Cache small/medium COGs (<= 64 MB) in memory for sub-millisecond hover point lookups."""
    key = str(tif_path)
    mtime = tif_path.stat().st_mtime
    with _point_array_lock:
        hit = _point_array_cache.get(key)
        if hit is not None and hit[0] == mtime:
            return hit[1], hit[2], hit[3], hit[4], hit[5]

    if tif_path.stat().st_size > 64 * 1024 * 1024:
        return None
    with rasterio.open(key) as src:
        arr = src.read()  # shape (bands, H, W)
        inv_tf = ~src.transform
        tr = Transformer.from_crs("EPSG:4326", src.crs, always_xy=True)
        h, w = src.height, src.width
    with _point_array_lock:
        _point_array_cache[key] = (mtime, arr, inv_tf, tr, h, w)
    return arr, inv_tf, tr, h, w


def _hex_to_rgb(hx: str) -> tuple[int, int, int]:
    h = hx.lstrip("#")
    return int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16)


def _build_lut(palette_hex: list[str]) -> np.ndarray:
    """Build a 256x4 uint8 RGBA lookup table linearly interpolated across hex stops."""
    stops = np.array([_hex_to_rgb(c) for c in palette_hex], dtype=np.float32)
    n_stops = len(stops)
    positions = np.linspace(0.0, 255.0, n_stops)
    xs = np.arange(256, dtype=np.float32)
    lut = np.zeros((256, 4), dtype=np.uint8)
    for ch in range(3):
        lut[:, ch] = np.clip(np.round(np.interp(xs, positions, stops[:, ch])), 0, 255).astype(np.uint8)
    lut[:, 3] = 255
    return lut


_NDVI_LUT = _build_lut(LAYER_REGISTRY["ndvi"]["vis"]["palette"])
_LST_LUT = _build_lut(LAYER_REGISTRY["lst"]["vis"]["palette"])


def _empty_tile_bytes(tile_size: int, fmt: str) -> bytes:
    key = (tile_size, fmt)
    cached = _EMPTY_TILE_CACHE.get(key)
    if cached is not None:
        return cached
    img = Image.new("RGBA", (tile_size, tile_size), (0, 0, 0, 0))
    buf = io.BytesIO()
    if fmt == "webp":
        img.save(buf, format="WEBP", quality=60, method=4)
    else:
        img.save(buf, format="PNG", compress_level=3)
    data = buf.getvalue()
    _EMPTY_TILE_CACHE[key] = data
    return data


def cog_paths(place_key: str, period: str) -> tuple[Path, Path]:
    pkey = sanitize_key(place_key)
    per = sanitize_key(period)
    return COGS_DIR / f"{pkey}_{per}.tif", COGS_DIR / f"{pkey}_{per}.meta.json"


def get_cog_status(place_key: str, period: str) -> str:
    tif_path, meta_path = cog_paths(place_key, period)
    if tif_path.exists() and meta_path.exists():
        return "ready"
    bkey = f"{sanitize_key(place_key)}:{sanitize_key(period)}"
    with _build_guard:
        if bkey in _building_keys:
            return "preparing"
    return "missing"


def get_cog_meta(place_key: str, period: str) -> dict[str, Any] | None:
    _, meta_path = cog_paths(place_key, period)
    if not meta_path.exists():
        return None
    try:
        return json.loads(meta_path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return None


def list_ready_cogs() -> list[dict[str, Any]]:
    items: list[dict[str, Any]] = []
    for meta_file in COGS_DIR.glob("*.meta.json"):
        tif_file = meta_file.with_name(meta_file.name.replace(".meta.json", ".tif"))
        if not tif_file.exists():
            continue
        try:
            data = json.loads(meta_file.read_text(encoding="utf-8"))
            data["cog_path"] = str(tif_file)
            data["cog_mtime"] = tif_file.stat().st_mtime
            items.append(data)
        except (OSError, json.JSONDecodeError):
            continue
    return items


def find_cog_for_point(lat: float, lng: float, period: str, place_key: str | None = None) -> tuple[Path, dict[str, Any]] | None:
    per = sanitize_key(period)
    if place_key:
        tif_path, meta_path = cog_paths(place_key, per)
        if tif_path.exists() and meta_path.exists():
            meta = get_cog_meta(place_key, per)
            if meta:
                b = meta.get("bounds")
                if not b or (b[0] <= lng <= b[2] and b[1] <= lat <= b[3]):
                    return tif_path, meta

    for item in list_ready_cogs():
        if sanitize_key(item.get("period", "")) != per:
            continue
        b = item.get("bounds")
        if b and len(b) == 4 and b[0] <= lng <= b[2] and b[1] <= lat <= b[3]:
            return Path(item["cog_path"]), item
    return None


def _encode_array_to_tile(arr: np.ndarray, mask: np.ndarray, layer: str, fmt: str) -> bytes:
    cfg = LAYER_REGISTRY[layer]["vis"]
    vmin = float(cfg["min"])
    vmax = float(cfg["max"])
    lut = _NDVI_LUT if layer == "ndvi" else _LST_LUT

    valid = (mask > 0) & np.isfinite(arr) & (arr > -9000.0)
    safe = np.where(valid, arr, vmin)
    norm = np.clip((safe - vmin) / max(1e-6, vmax - vmin), 0.0, 1.0)
    idx = np.round(norm * 255.0).astype(np.uint8)
    rgba = lut[idx].copy()
    rgba[..., 3] = np.where(valid, 255, 0)

    img = Image.fromarray(rgba, mode="RGBA")
    buf = io.BytesIO()
    if fmt == "webp":
        img.save(buf, format="WEBP", quality=85, method=4)
    else:
        img.save(buf, format="PNG", compress_level=3)
    return buf.getvalue()


def render_cog_tile(
    place_key: str,
    period: str,
    layer: str,
    z: int,
    x: int,
    y: int,
    tile_size: int = 512,
    fmt: str = "webp",
    outside_none: bool = False,
) -> bytes | None:
    """Render a colored PNG/WebP tile from a local Cloud Optimized GeoTIFF via rio-tiler."""
    tif_path, _ = cog_paths(place_key, period)
    if not tif_path.exists():
        return None
    bidx = 1 if layer == "ndvi" else 2
    try:
        dst = _get_thread_reader(tif_path)
        tile = dst.tile(x, y, z, tilesize=tile_size, indexes=(bidx,))
        arr = np.asarray(tile.data[0], dtype=np.float32)
        raw_mask = np.asarray(tile.mask)
        mask = raw_mask[0] if raw_mask.ndim == 3 else raw_mask
        return _encode_array_to_tile(arr, mask, layer, fmt)
    except TileOutsideBounds:
        return None if outside_none else _empty_tile_bytes(tile_size, fmt)


def query_cog_point(
    lat: float,
    lng: float,
    period: str,
    place_key: str | None = None,
) -> dict[str, Any] | None:
    """Answer point inspection from cached COG via in-memory index or rio-tiler Reader.point()."""
    matched = find_cog_for_point(lat, lng, period, place_key=place_key)
    if matched is None:
        return None
    tif_path, meta = matched

    vals: list[float] | None = None
    mem_entry = _get_point_array(tif_path)
    if mem_entry is not None:
        arr, inv_tf, tr, h, w = mem_entry
        px, py = tr.transform(lng, lat)
        col_f, row_f = inv_tf @ (px, py)
        col, row = int(math.floor(col_f)), int(math.floor(row_f))
        if not (0 <= row < h and 0 <= col < w):
            return None
        vals = [float(arr[b, row, col]) for b in range(min(3, arr.shape[0]))]
    else:
        try:
            dst = _get_thread_reader(tif_path)
            pt = dst.point(lng, lat, indexes=(1, 2, 3))
            vals = [float(v) for v in pt.data]
        except PointOutsideBounds:
            return None
    raw_ndvi = vals[0] if len(vals) > 0 else -9999.0
    raw_lst = vals[1] if len(vals) > 1 else -9999.0
    raw_lc = vals[2] if len(vals) > 2 else -9999.0

    ndvi_val = round(raw_ndvi, 3) if math.isfinite(raw_ndvi) and raw_ndvi > -9000.0 else None
    lst_val = round(raw_lst, 1) if math.isfinite(raw_lst) and raw_lst > -9000.0 else None
    lc_code = int(round(raw_lc)) if math.isfinite(raw_lc) and raw_lc > -9000.0 else None
    land_cover = WORLDCOVER_CLASSES.get(lc_code) if lc_code is not None else None

    ndvi_class, ndvi_color = classify_ndvi_detail(ndvi_val, lc_code)
    no_data = ndvi_val is None
    if no_data:
        no_data_reason = "water" if lc_code == 80 else "cloud_masked"
    else:
        no_data_reason = None

    sat_parts = ["Sentinel-2"]
    if lst_val is not None:
        sat_parts.append(meta.get("lst_source", "Landsat 8/9"))

    return {
        "lat": round(lat, 6),
        "lng": round(lng, 6),
        "ndvi": ndvi_val,
        "ndvi_class": ndvi_class,
        "ndvi_color": ndvi_color,
        "lst_celsius": lst_val,
        "lst_source": meta.get("lst_source", "Landsat 8/9") if lst_val is not None else None,
        "land_cover": land_cover,
        "land_cover_code": lc_code,
        "satellite": meta.get("satellite", "Sentinel-2"),
        "satellites": sat_parts,
        "image_date": meta.get("image_date") or meta.get("end_date"),
        "lst_image_date": meta.get("lst_image_date") or meta.get("end_date"),
        "image_dates": {"start": meta.get("start_date"), "end": meta.get("end_date")},
        "scene_count": meta.get("s2_scene_count", 0),
        "confidence": meta.get("confidence", "high"),
        "no_data": no_data,
        "no_data_reason": no_data_reason,
        "source_mode": "cog_titiler",
    }


def _compute_adaptive_scale_m(bbox: list[float], target_max_pixels: int = 700_000, min_scale: int = 35) -> int:
    minx, miny, maxx, maxy = bbox
    mid_lat = (miny + maxy) / 2.0
    width_m = abs(maxx - minx) * 111_320.0 * max(0.1, math.cos(math.radians(mid_lat)))
    height_m = abs(maxy - miny) * 111_132.0
    area_m2 = max(1.0, width_m * height_m)
    scale = int(math.ceil(math.sqrt(area_m2 / float(target_max_pixels))))
    return max(min_scale, min(120, scale))


def build_cog_sync(place_key: str, period: str, bbox: list[float], year: int | None = None) -> dict[str, Any]:
    """Export a 3-band (NDVI, LST_C, WorldCover) composite from GEE once and convert to a local COG."""
    pkey = sanitize_key(place_key)
    per = sanitize_key(period)
    bkey = f"{pkey}:{per}"
    tif_path, meta_path = cog_paths(pkey, per)
    if tif_path.exists() and meta_path.exists():
        meta = get_cog_meta(pkey, per)
        if meta:
            return meta

    with _build_guard:
        if bkey in _building_keys:
            return {"place_key": pkey, "period": per, "status": "preparing"}
        _building_keys.add(bkey)
        _failed_keys.pop(bkey, None)

    t0 = time.perf_counter()
    raw_tmp = COGS_DIR / f"{pkey}_{per}.{os.getpid()}.raw.tif"
    ovr_tmp = COGS_DIR / f"{pkey}_{per}.{os.getpid()}.ovr.tif"
    cog_tmp = COGS_DIR / f"{pkey}_{per}.{os.getpid()}.cog.tif"
    try:
        init_ee()
        start_date, end_date = resolve_period_dates(per, year)
        # Pad bbox slightly (~1.2 km) so edge tiles never clip abruptly
        pad_deg = 0.012
        padded_bbox = [bbox[0] - pad_deg, bbox[1] - pad_deg, bbox[2] + pad_deg, bbox[3] + pad_deg]
        aoi = ee.Geometry.Rectangle(padded_bbox)

        ndvi_img, s2_count, s2_latest = build_s2_ndvi_with_meta(aoi, start_date, end_date)
        if per == "monsoon":
            lst_img = build_modis_lst_composite(aoi, start_date, end_date)
            lst_count, lst_latest, lst_source = 0, end_date, "MODIS"
        else:
            lst_img, lst_count, lst_latest = build_landsat_lst_with_meta(aoi, start_date, end_date)
            lst_source = "Landsat 8/9"

        wc = ee.ImageCollection("ESA/WorldCover/v200").first().clip(aoi).select("Map").toFloat().rename("LC")
        stack = ndvi_img.toFloat().rename("NDVI").addBands(lst_img.toFloat().rename("LST_C")).addBands(wc).unmask(-9999.0)

        scale_m = _compute_adaptive_scale_m(padded_bbox)
        dl_url = stack.getDownloadURL(
            {
                "name": f"{pkey}_{per}",
                "region": aoi,
                "scale": scale_m,
                "crs": "EPSG:3857",
                "format": "GEO_TIFF",
            }
        )
        with httpx.Client(timeout=90.0) as client:
            resp = client.get(dl_url)
            resp.raise_for_status()
            raw_tmp.write_bytes(resp.content)

        # Build tiled GeoTIFF with overviews, then copy into COG layout (IFDs before data)
        with rasterio.open(raw_tmp) as src:
            profile = src.profile.copy()
            profile.update(
                driver="GTiff",
                tiled=True,
                blockxsize=256,
                blockysize=256,
                compress="DEFLATE",
                nodata=-9999.0,
                interleave="pixel",
            )
            data = src.read()
            with rasterio.open(ovr_tmp, "w", **profile) as dst:
                dst.write(data)
                dst.set_band_description(1, "NDVI")
                dst.set_band_description(2, "LST_C")
                dst.set_band_description(3, "WorldCover")
                dst.build_overviews([2, 4, 8, 16, 32], Resampling.nearest)
                dst.update_tags(ns="rio_overview", resampling="nearest")

        rio_copy(
            ovr_tmp,
            cog_tmp,
            driver="GTiff",
            tiled=True,
            blockxsize=256,
            blockysize=256,
            compress="DEFLATE",
            copy_src_overviews=True,
        )
        os.replace(cog_tmp, tif_path)

        conf = "high" if s2_count >= 3 else ("medium" if s2_count >= 1 else "estimated")
        meta_payload = {
            "place_key": pkey,
            "period": per,
            "bounds": [round(x, 4) for x in padded_bbox],
            "start_date": start_date,
            "end_date": end_date,
            "image_date": s2_latest or end_date,
            "lst_image_date": lst_latest or end_date,
            "s2_scene_count": s2_count,
            "landsat_scene_count": lst_count,
            "lst_source": lst_source,
            "satellite": "Sentinel-2",
            "confidence": conf,
            "scale_m": scale_m,
            "size_bytes": tif_path.stat().st_size,
            "build_seconds": round(time.perf_counter() - t0, 2),
            "built_at": datetime.now(timezone.utc).isoformat(),
            "status": "ready",
        }
        meta_tmp = meta_path.with_suffix(".tmp")
        meta_tmp.write_text(json.dumps(meta_payload, indent=2), encoding="utf-8")
        os.replace(meta_tmp, meta_path)

        # Invalidate any older GEE proxy fallback tiles so next requests serve crisp COG tiles
        tile_cache_manager.invalidate_place_period(pkey, per)
        logger.info(
            "Built COG %s (%d KB, scale=%dm) in %.2fs",
            tif_path.name,
            meta_payload["size_bytes"] // 1024,
            scale_m,
            meta_payload["build_seconds"],
        )
        return meta_payload
    except Exception as exc:
        logger.warning("COG build failed for %s:%s: %s", pkey, per, exc)
        _failed_keys[bkey] = str(exc)
        return {"place_key": pkey, "period": per, "status": "failed", "error": str(exc)}
    finally:
        with _build_guard:
            _building_keys.discard(bkey)
        for p in (raw_tmp, ovr_tmp, cog_tmp):
            if p.exists():
                p.unlink(missing_ok=True)


def cog_build_metrics() -> dict[str, Any]:
    with _build_guard:
        preparing = sorted(_building_keys)
        failed = dict(_failed_keys)
    ready = [f"{c.get('place_key')}:{c.get('period')}" for c in list_ready_cogs()]
    return {
        "cogs_ready": ready,
        "cogs_preparing": preparing,
        "cogs_failed": failed,
    }


def make_bbox_hash(bbox: list[float]) -> str:
    norm = [round(float(x), 4) for x in bbox]
    return "aoi_" + hashlib.sha256(json.dumps(norm).encode("utf-8")).hexdigest()[:12]
