import asyncio
import hashlib
import logging
import math
import os
import re
import threading
import time
from collections import deque
from pathlib import Path
from typing import Any, Awaitable, Callable

from cachetools import TTLCache

logger = logging.getLogger(__name__)

TILE_CACHE_DIR = Path(__file__).resolve().parents[2] / "data" / "tile_cache"
_SAFE_KEY_RE = re.compile(r"[^a-zA-Z0-9_-]+")


def sanitize_key(raw: str) -> str:
    cleaned = _SAFE_KEY_RE.sub("_", raw.strip().lower()).strip("_")
    return cleaned or "default"


def deg2tile(lat_deg: float, lon_deg: float, zoom: int) -> tuple[int, int]:
    lat_clamped = max(-85.0511, min(85.0511, lat_deg))
    lat_rad = math.radians(lat_clamped)
    n = 1 << zoom
    x = int((lon_deg + 180.0) / 360.0 * n)
    y = int((1.0 - math.asinh(math.tan(lat_rad)) / math.pi) / 2.0 * n)
    return max(0, min(n - 1, x)), max(0, min(n - 1, y))


def tiles_for_bbox(bbox: list[float], min_zoom: int = 8, max_zoom: int = 12, max_tiles: int = 120) -> list[tuple[int, int, int]]:
    """Return (z, x, y) slippy tiles covering bbox [minx, miny, maxx, maxy]."""
    minx, miny, maxx, maxy = bbox
    coords: list[tuple[int, int, int]] = []
    for z in range(min_zoom, max_zoom + 1):
        x0, y0 = deg2tile(maxy, minx, z)
        x1, y1 = deg2tile(miny, maxx, z)
        x_lo, x_hi = min(x0, x1), max(x0, x1)
        y_lo, y_hi = min(y0, y1), max(y0, y1)
        for x in range(x_lo, x_hi + 1):
            for y in range(y_lo, y_hi + 1):
                coords.append((z, x, y))
                if len(coords) >= max_tiles:
                    return coords
    return coords


def compute_etag(payload: bytes) -> str:
    return f'"{hashlib.sha256(payload).hexdigest()[:20]}"'


def _percentile(samples: list[float], pct: float) -> float:
    if not samples:
        return 0.0
    ordered = sorted(samples)
    idx = (len(ordered) - 1) * pct
    lo = int(math.floor(idx))
    hi = min(len(ordered) - 1, lo + 1)
    frac = idx - lo
    return round(ordered[lo] * (1.0 - frac) + ordered[hi] * frac, 2)


class TileMetrics:
    """Thread-safe tracker for tile cache hit rates and p50/p95 latencies."""

    def __init__(self, window: int = 2000) -> None:
        self._lock = threading.Lock()
        self.total_requests = 0
        self.mem_hits = 0
        self.disk_hits = 0
        self.not_modified = 0
        self.cog_renders = 0
        self.gee_fetches = 0
        self.errors = 0
        self.prewarmed_tiles = 0
        self.latencies_ms: deque[float] = deque(maxlen=window)
        self.cache_latencies_ms: deque[float] = deque(maxlen=window)
        self.cog_latencies_ms: deque[float] = deque(maxlen=window)
        self.gee_latencies_ms: deque[float] = deque(maxlen=window)

    def record(self, status: str, latency_ms: float) -> None:
        with self._lock:
            self.total_requests += 1
            self.latencies_ms.append(latency_ms)
            if status == "HIT-MEM":
                self.mem_hits += 1
                self.cache_latencies_ms.append(latency_ms)
            elif status == "HIT-DISK":
                self.disk_hits += 1
                self.cache_latencies_ms.append(latency_ms)
            elif status == "NOT-MODIFIED":
                self.not_modified += 1
                self.cache_latencies_ms.append(latency_ms)
            elif status == "MISS-COG":
                self.cog_renders += 1
                self.cog_latencies_ms.append(latency_ms)
            elif status == "MISS-GEE":
                self.gee_fetches += 1
                self.gee_latencies_ms.append(latency_ms)
            elif status == "ERROR":
                self.errors += 1

            should_log = self.total_requests % 10 == 0
            if should_log:
                snap = self._snapshot_unlocked()
                logger.info(
                    "TileCache metrics: requests=%d hit_rate=%.1f%% (mem=%d disk=%d 304=%d) "
                    "cog_renders=%d gee_fetches=%d p50=%.1fms p95=%.1fms",
                    snap["total_requests"],
                    snap["hit_rate_pct"],
                    snap["mem_hits"],
                    snap["disk_hits"],
                    snap["not_modified"],
                    snap["cog_renders"],
                    snap["gee_fetches"],
                    snap["p50_ms"],
                    snap["p95_ms"],
                )

    def add_prewarmed(self, count: int) -> None:
        with self._lock:
            self.prewarmed_tiles += count

    def _snapshot_unlocked(self) -> dict[str, Any]:
        hits = self.mem_hits + self.disk_hits + self.not_modified
        hit_rate = round((hits / self.total_requests) * 100.0, 1) if self.total_requests else 0.0
        lats = list(self.latencies_ms)
        return {
            "total_requests": self.total_requests,
            "cache_hits": hits,
            "mem_hits": self.mem_hits,
            "disk_hits": self.disk_hits,
            "not_modified": self.not_modified,
            "cog_renders": self.cog_renders,
            "gee_fetches": self.gee_fetches,
            "errors": self.errors,
            "prewarmed_tiles": self.prewarmed_tiles,
            "gee_calls_saved": hits + self.cog_renders,
            "hit_rate_pct": hit_rate,
            "p50_ms": _percentile(lats, 0.50),
            "p95_ms": _percentile(lats, 0.95),
            "cache_p50_ms": _percentile(list(self.cache_latencies_ms), 0.50),
            "cog_p50_ms": _percentile(list(self.cog_latencies_ms), 0.50),
            "gee_p50_ms": _percentile(list(self.gee_latencies_ms), 0.50),
        }

    def snapshot(self) -> dict[str, Any]:
        with self._lock:
            return self._snapshot_unlocked()


class TileCacheManager:
    """Two-tier (memory LRU + disk) tile cache with single-flight deduplication and z8-12 prewarmer."""

    def __init__(self, cache_dir: Path = TILE_CACHE_DIR) -> None:
        self.cache_dir = cache_dir
        self.cache_dir.mkdir(parents=True, exist_ok=True)
        self._mem_lock = threading.Lock()
        # Store (bytes, etag, source_mode, created_ts, ttl_sec)
        self._mem: TTLCache[str, tuple[bytes, str, str, float, int]] = TTLCache(maxsize=2048, ttl=21600)
        self._inflight_guard = asyncio.Lock()
        self._inflight_locks: dict[str, asyncio.Lock] = {}
        self._prewarming_keys: set[str] = set()
        self._prewarmed_keys: set[str] = set()
        self.metrics = TileMetrics()

    @staticmethod
    def _mem_key(place_key: str, period: str, layer: str, tile_size: int, fmt: str, z: int, x: int, y: int) -> str:
        return f"{place_key}:{period}:{layer}:s{tile_size}:{fmt}:{z}:{x}:{y}"

    def _disk_path(self, place_key: str, period: str, layer: str, tile_size: int, fmt: str, z: int, x: int, y: int) -> Path:
        return self.cache_dir / place_key / period / layer / f"s{tile_size}_{fmt}" / f"{z}_{x}_{y}.{fmt}"

    def _etag_path(self, tile_path: Path) -> Path:
        return tile_path.with_suffix(tile_path.suffix + ".etag")

    def get_cached(
        self,
        place_key: str,
        period: str,
        layer: str,
        tile_size: int,
        fmt: str,
        z: int,
        x: int,
        y: int,
        min_mtime: float = 0.0,
    ) -> tuple[bytes, str, str, str] | None:
        """Return (data, etag, cache_status, source_mode) if present and fresh, else None."""
        mkey = self._mem_key(place_key, period, layer, tile_size, fmt, z, x, y)
        now = time.time()
        with self._mem_lock:
            entry = self._mem.get(mkey)
            if entry is not None:
                data, etag, src_mode, created_ts, ttl_sec = entry
                if (now - created_ts) <= ttl_sec and created_ts >= min_mtime:
                    return data, etag, "HIT-MEM", src_mode
                del self._mem[mkey]

        tpath = self._disk_path(place_key, period, layer, tile_size, fmt, z, x, y)
        if not tpath.exists():
            return None
        try:
            stat = tpath.stat()
            if stat.st_mtime < min_mtime:
                return None
            # GEE fallback tiles expire after 6h; COG tiles stay valid until COG file is rebuilt
            epath = self._etag_path(tpath)
            src_mode = "cog_titiler"
            etag = ""
            if epath.exists():
                meta_txt = epath.read_text(encoding="utf-8").strip()
                parts = meta_txt.split("|", 1)
                etag = parts[0]
                if len(parts) > 1:
                    src_mode = parts[1]
            if src_mode != "cog_titiler" and (now - stat.st_mtime) > 21600:
                return None
            data = tpath.read_bytes()
            if not etag:
                etag = compute_etag(data)
            ttl_sec = 21600 if src_mode == "cog_titiler" else 1800
            with self._mem_lock:
                self._mem[mkey] = (data, etag, src_mode, stat.st_mtime, ttl_sec)
            return data, etag, "HIT-DISK", src_mode
        except OSError:
            return None

    def put_cached(
        self,
        place_key: str,
        period: str,
        layer: str,
        tile_size: int,
        fmt: str,
        z: int,
        x: int,
        y: int,
        data: bytes,
        source_mode: str,
    ) -> str:
        etag = compute_etag(data)
        now = time.time()
        ttl_sec = 21600 if source_mode == "cog_titiler" else 1800
        mkey = self._mem_key(place_key, period, layer, tile_size, fmt, z, x, y)
        with self._mem_lock:
            self._mem[mkey] = (data, etag, source_mode, now, ttl_sec)

        tpath = self._disk_path(place_key, period, layer, tile_size, fmt, z, x, y)
        tpath.parent.mkdir(parents=True, exist_ok=True)
        tmp = tpath.with_suffix(f".{os.getpid()}.{threading.get_ident()}.tmp")
        try:
            tmp.write_bytes(data)
            os.replace(tmp, tpath)
            epath = self._etag_path(tpath)
            etmp = epath.with_suffix(".tmp")
            etmp.write_text(f"{etag}|{source_mode}", encoding="utf-8")
            os.replace(etmp, epath)
        except OSError as exc:
            logger.debug("Disk tile cache write skipped (%s): %s", tpath, exc)
            if tmp.exists():
                tmp.unlink(missing_ok=True)
        return etag

    def invalidate_place_period(self, place_key: str, period: str) -> None:
        prefix = f"{place_key}:{period}:"
        with self._mem_lock:
            for k in [k for k in self._mem.keys() if k.startswith(prefix)]:
                del self._mem[k]
        self._prewarmed_keys = {k for k in self._prewarmed_keys if not k.startswith(prefix)}

    async def get_inflight_lock(self, key: str) -> asyncio.Lock:
        async with self._inflight_guard:
            lock = self._inflight_locks.get(key)
            if lock is None:
                lock = asyncio.Lock()
                self._inflight_locks[key] = lock
            return lock

    def is_prewarmed(self, place_key: str, period: str, layer: str, tile_size: int, fmt: str) -> bool:
        return f"{place_key}:{period}:{layer}:s{tile_size}:{fmt}" in self._prewarmed_keys

    async def prewarm_bbox(
        self,
        place_key: str,
        period: str,
        layer: str,
        bbox: list[float],
        tile_size: int,
        fmt: str,
        render_fn: Callable[[int, int, int], Awaitable[tuple[bytes, str] | None]],
        min_zoom: int = 8,
        max_zoom: int = 12,
        concurrency: int = 4,
    ) -> int:
        pkey = f"{place_key}:{period}:{layer}:s{tile_size}:{fmt}"
        if pkey in self._prewarmed_keys or pkey in self._prewarming_keys:
            return 0
        self._prewarming_keys.add(pkey)
        warmed = 0
        sem = asyncio.Semaphore(concurrency)
        try:
            coords = tiles_for_bbox(bbox, min_zoom=min_zoom, max_zoom=max_zoom)

            async def _warm_one(z: int, x: int, y: int) -> None:
                nonlocal warmed
                if self.get_cached(place_key, period, layer, tile_size, fmt, z, x, y) is not None:
                    return
                async with sem:
                    res = await render_fn(z, x, y)
                    if res is not None:
                        data, src_mode = res
                        self.put_cached(place_key, period, layer, tile_size, fmt, z, x, y, data, src_mode)
                        warmed += 1

            await asyncio.gather(*(_warm_one(z, x, y) for z, x, y in coords), return_exceptions=True)
            self._prewarmed_keys.add(pkey)
            self.metrics.add_prewarmed(warmed)
            logger.info(
                "Prewarmed %d tiles (z%d-z%d) for place=%s period=%s layer=%s size=%d",
                warmed,
                min_zoom,
                max_zoom,
                place_key,
                period,
                layer,
                tile_size,
            )
            return warmed
        finally:
            self._prewarming_keys.discard(pkey)


tile_cache_manager = TileCacheManager()
