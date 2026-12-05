"""Place naming service: fetch real names from Overpass and assign to H3 cells."""
import hashlib
import json
import logging
import math
import threading
import time
from datetime import datetime, timedelta
from pathlib import Path
from typing import Any

import httpx
from shapely.geometry import Point, Polygon, shape

logger = logging.getLogger(__name__)

CACHE_DIR = Path(__file__).resolve().parents[2] / "data" / "place_names_cache"
CACHE_DIR.mkdir(parents=True, exist_ok=True)

OVERPASS_URLS = [
    "https://overpass-api.de/api/interpreter",
    "https://overpass.kumi.systems/api/interpreter",
]
OVERPASS_TIMEOUT = 4
CACHE_TTL_DAYS = 7

_cache_lock = threading.Lock()
_mem_cache: dict[str, dict[str, Any]] = {}
_inflight_locks: dict[str, threading.Lock] = {}
_mirror_cooldowns: dict[str, float] = {}
MIRROR_COOLDOWN_SEC = 60.0


def _get_inflight_lock(cache_key: str) -> threading.Lock:
    with _cache_lock:
        lock = _inflight_locks.get(cache_key)
        if lock is None:
            lock = threading.Lock()
            _inflight_locks[cache_key] = lock
        return lock


def _cache_key(lat: float, lng: float, radius_km: float, lang: str = "en") -> str:
    """Generate cache key for a focus area."""
    # Snap to ~500m grid to increase cache hits
    lat_snap = round(lat / 0.005) * 0.005
    lng_snap = round(lng / 0.005) * 0.005
    r_snap = round(radius_km, 1)
    return f"{lat_snap:.3f}_{lng_snap:.3f}_r{r_snap}_{lang}"


def _cache_path(cache_key: str) -> Path:
    """Path for persistent cache file."""
    safe_key = cache_key.replace(".", "_").replace("-", "m")
    return CACHE_DIR / f"{safe_key}.json"


def _load_cache(cache_key: str, allow_stale: bool = False) -> dict[str, Any] | None:
    """Load from memory or disk cache if not expired (or stale up to 30d as fallback)."""
    max_age = (30 * 86400) if allow_stale else (CACHE_TTL_DAYS * 86400)
    with _cache_lock:
        if cache_key in _mem_cache:
            entry = _mem_cache[cache_key]
            if time.time() - entry.get("cached_at", 0) < max_age:
                return entry

    path = _cache_path(cache_key)
    if not path.exists():
        return None

    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        if time.time() - data.get("cached_at", 0) < max_age:
            with _cache_lock:
                _mem_cache[cache_key] = data
            return data
    except Exception as exc:
        logger.debug("Failed to load place names cache %s: %s", cache_key, exc)

    return None


def _save_cache(cache_key: str, data: dict[str, Any]) -> None:
    """Save to memory and disk cache."""
    data["cached_at"] = time.time()
    with _cache_lock:
        _mem_cache[cache_key] = data
    try:
        _cache_path(cache_key).write_text(json.dumps(data), encoding="utf-8")
    except Exception as exc:
        logger.debug("Failed to persist place names cache: %s", exc)


def _fetch_overpass_data(lat: float, lng: float, radius_km: float, lang: str = "en") -> dict[str, Any]:
    """Fetch place names, boundaries, landmarks and roads from Overpass API."""
    # Bounding box with small margin (~10%)
    margin = radius_km / 111.0 * 1.1
    bbox_s = lat - margin
    bbox_n = lat + margin
    bbox_w = lng - margin * 1.0 / max(0.1, math.cos(math.radians(lat)))
    bbox_e = lng + margin * 1.0 / max(0.1, math.cos(math.radians(lat)))

    # Overpass QL query
    name_field = f'"name:{lang}"' if lang != "en" else '"name:en","name"'
    query = f"""
[out:json][timeout:{OVERPASS_TIMEOUT}];
(
  node["place"~"neighbourhood|suburb|quarter|village|hamlet|town"]({bbox_s},{bbox_w},{bbox_n},{bbox_e});
  way["place"~"neighbourhood|suburb"]({bbox_s},{bbox_w},{bbox_n},{bbox_e});
  relation["place"~"neighbourhood|suburb"]({bbox_s},{bbox_w},{bbox_n},{bbox_e});
  node["railway"="station"]({bbox_s},{bbox_w},{bbox_n},{bbox_e});
  node["amenity"~"school|hospital|place_of_worship|market"]({bbox_s},{bbox_w},{bbox_n},{bbox_e});
  node["leisure"="park"]({bbox_s},{bbox_w},{bbox_n},{bbox_e});
  way["highway"~"primary|secondary|tertiary|residential"]["name"]({bbox_s},{bbox_w},{bbox_n},{bbox_e});
);
out body;
>;
out skel qt;
"""

    t0 = time.perf_counter()
    last_error = None
    now = time.time()
    active_urls = [u for u in OVERPASS_URLS if _mirror_cooldowns.get(u, 0.0) <= now]
    if not active_urls:
        return {"success": False, "elapsed_ms": 0.0, "error": "All Overpass mirrors in cooldown"}

    for attempt_idx, url in enumerate(active_urls):
        if attempt_idx > 0:
            time.sleep(0.4 * (2 ** (attempt_idx - 1)))
        try:
            with httpx.Client(timeout=OVERPASS_TIMEOUT + 1.5, trust_env=False) as client:
                resp = client.post(
                    url,
                    data={"data": query},
                    headers={
                        "Content-Type": "application/x-www-form-urlencoded",
                        "User-Agent": "CHHAYA/1.0 (+https://github.com/SarthakMandhare34/CHHAYA-PROJECT)",
                    },
                )
                elapsed_ms = round((time.perf_counter() - t0) * 1000, 1)

                if resp.status_code != 200:
                    logger.warning("Overpass %s returned %d, cooling down & trying next mirror", url, resp.status_code)
                    if resp.status_code in (429, 502, 503, 504):
                        _mirror_cooldowns[url] = time.time() + MIRROR_COOLDOWN_SEC
                    last_error = f"HTTP {resp.status_code}"
                    continue

                # Detect HTML error pages (rate limit, Cloudflare, nginx errors)
                content_type = resp.headers.get("content-type", "").lower()
                if "html" in content_type or resp.text.strip().startswith("<"):
                    logger.warning("Overpass %s returned HTML (not JSON), cooling down & trying next mirror", url)
                    _mirror_cooldowns[url] = time.time() + MIRROR_COOLDOWN_SEC
                    last_error = "HTML response (rate limited or error)"
                    continue

                result = resp.json()
                if not isinstance(result, dict) or not isinstance(result.get("elements"), list):
                    logger.warning("Overpass %s returned invalid JSON schema, trying next mirror", url)
                    last_error = "Invalid Overpass JSON schema"
                    continue
                elements = result["elements"]

                # Parse into structured data
                places: list[dict] = []  # nodes with place=*
                boundaries: list[dict] = []  # ways/relations with place=* and polygon geometry
                landmarks: list[dict] = []  # amenities, stations, parks
                roads: list[dict] = []  # named highways

                nodes_by_id = {el["id"]: el for el in elements if el["type"] == "node"}

                for el in elements:
                    tags = el.get("tags", {})
                    name_val = tags.get(f"name:{lang}") or tags.get("name")
                    if not name_val:
                        continue

                    if el["type"] == "node":
                        pt = {"lat": el["lat"], "lon": el["lon"], "name": name_val, "tags": tags}
                        if "place" in tags:
                            places.append(pt)
                        elif any(k in tags for k in ("railway", "amenity", "leisure")):
                            landmarks.append(pt)

                    elif el["type"] == "way":
                        if "place" in tags and "nodes" in el:
                            # Build polygon from node refs
                            coords = []
                            for nid in el["nodes"]:
                                if nid in nodes_by_id:
                                    n = nodes_by_id[nid]
                                    coords.append([n["lon"], n["lat"]])
                            if len(coords) >= 3:
                                boundaries.append({"coords": coords, "name": name_val, "tags": tags})
                        elif "highway" in tags:
                            # Road: pick midpoint of first and last node for distance calc
                            if "nodes" in el and len(el["nodes"]) >= 2:
                                first_id, last_id = el["nodes"][0], el["nodes"][-1]
                                if first_id in nodes_by_id and last_id in nodes_by_id:
                                    n1, n2 = nodes_by_id[first_id], nodes_by_id[last_id]
                                    mid_lat = (n1["lat"] + n2["lat"]) / 2.0
                                    mid_lon = (n1["lon"] + n2["lon"]) / 2.0
                                    roads.append({"lat": mid_lat, "lon": mid_lon, "name": name_val, "tags": tags})

                    elif el["type"] == "relation" and "place" in tags:
                        # Multipolygon boundaries: skip for now (complex to parse outer/inner)
                        pass

                logger.info("Overpass %s success: %d places, %d boundaries, %d landmarks, %d roads (%d ms)",
                            url, len(places), len(boundaries), len(landmarks), len(roads), elapsed_ms)
                return {
                    "success": True,
                    "elapsed_ms": elapsed_ms,
                    "url": url,
                    "places": places,
                    "boundaries": boundaries,
                    "landmarks": landmarks,
                    "roads": roads,
                    "count": len(places) + len(boundaries) + len(landmarks) + len(roads),
                }

        except httpx.TimeoutException:
            elapsed_ms = round((time.perf_counter() - t0) * 1000, 1)
            logger.warning("Overpass %s timeout after %d ms, trying next", url, elapsed_ms)
            last_error = "Timeout"
        except json.JSONDecodeError as exc:
            elapsed_ms = round((time.perf_counter() - t0) * 1000, 1)
            logger.warning("Overpass %s JSON parse error (%s), trying next", url, exc)
            last_error = f"JSON error: {exc}"
        except Exception as exc:
            elapsed_ms = round((time.perf_counter() - t0) * 1000, 1)
            logger.warning("Overpass %s error: %s, trying next", url, exc)
            last_error = str(exc)

    elapsed_ms = round((time.perf_counter() - t0) * 1000, 1)
    logger.error("All Overpass mirrors failed: %s", last_error)
    return {"success": False, "elapsed_ms": elapsed_ms, "error": last_error or "All mirrors failed"}


def _haversine_km(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    """Distance in km between two points."""
    r = 6371.0
    phi1, phi2 = math.radians(lat1), math.radians(lat2)
    dphi = math.radians(lat2 - lat1)
    dlambda = math.radians(lon2 - lon1)
    a = math.sin(dphi / 2) ** 2 + math.cos(phi1) * math.cos(phi2) * math.sin(dlambda / 2) ** 2
    return 2 * r * math.asin(math.sqrt(a))


def _direction_label(lat1: float, lon1: float, lat2: float, lon2: float) -> str:
    """Cardinal direction from (lat1,lon1) to (lat2,lon2)."""
    dx = lon2 - lon1
    dy = lat2 - lat1
    angle = math.degrees(math.atan2(dx, dy))
    angle = (angle + 360) % 360
    if angle < 22.5 or angle >= 337.5:
        return "N"
    elif angle < 67.5:
        return "NE"
    elif angle < 112.5:
        return "E"
    elif angle < 157.5:
        return "SE"
    elif angle < 202.5:
        return "S"
    elif angle < 247.5:
        return "SW"
    elif angle < 292.5:
        return "W"
    else:
        return "NW"


def name_h3_cell(
    h3_lat: float,
    h3_lon: float,
    focus_lat: float,
    focus_lng: float,
    focus_name: str,
    overpass_data: dict[str, Any],
    lang: str = "en",
) -> dict[str, Any]:
    """
    Assign a name to a single H3 cell using priority rules:
    (a) boundary polygon containing the cell centre
    (b) nearest place node within 1.5 km
    (c) "Near {landmark}" within 300 m
    (d) "Near {road name}" within 150 m
    (e) fallback "{distance} {direction} of {focus_name}"
    """
    # (a) Check boundaries
    pt = Point(h3_lon, h3_lat)
    for boundary in overpass_data.get("boundaries", []):
        try:
            poly = Polygon(boundary["coords"])
            if poly.contains(pt):
                return {
                    "name": boundary["name"],
                    "name_source": "polygon",
                    "secondary_label": None,
                }
        except Exception:
            pass

    # (b) Nearest place within 1.5 km
    nearest_place = None
    nearest_place_dist = 1.5
    for place in overpass_data.get("places", []):
        dist = _haversine_km(h3_lat, h3_lon, place["lat"], place["lon"])
        if dist < nearest_place_dist:
            nearest_place = place
            nearest_place_dist = dist

    if nearest_place:
        return {
            "name": nearest_place["name"],
            "name_source": "place",
            "secondary_label": None,
        }

    # (c) Nearest landmark within 300 m
    nearest_landmark = None
    nearest_landmark_dist = 0.3
    for lm in overpass_data.get("landmarks", []):
        dist = _haversine_km(h3_lat, h3_lon, lm["lat"], lm["lon"])
        if dist < nearest_landmark_dist:
            nearest_landmark = lm
            nearest_landmark_dist = dist

    if nearest_landmark:
        return {
            "name": f"Near {nearest_landmark['name']}",
            "name_source": "landmark",
            "secondary_label": None,
        }

    # (d) Nearest road within 150 m
    nearest_road = None
    nearest_road_dist = 0.15
    for road in overpass_data.get("roads", []):
        dist = _haversine_km(h3_lat, h3_lon, road["lat"], road["lon"])
        if dist < nearest_road_dist:
            nearest_road = road
            nearest_road_dist = dist

    if nearest_road:
        return {
            "name": f"Near {nearest_road['name']}",
            "name_source": "road",
            "secondary_label": None,
        }

    # (e) Fallback: distance and direction from focus
    dist_km = _haversine_km(h3_lat, h3_lon, focus_lat, focus_lng)
    direction = _direction_label(focus_lat, focus_lng, h3_lat, h3_lon)
    fallback_name = f"{dist_km:.1f} km {direction} of {focus_name}"

    return {
        "name": fallback_name,
        "name_source": "fallback",
        "secondary_label": None,
    }


_prewarm_scheduled: set[str] = set()


def _prewarm_later(lat: float, lng: float, radius_km: float, lang: str) -> None:
    """Schedule a background Overpass fetch (once per cache_key) after a 60 s delay."""
    cache_key = _cache_key(lat, lng, radius_km, lang)
    if cache_key in _prewarm_scheduled:
        return
    _prewarm_scheduled.add(cache_key)

    def _worker():
        time.sleep(60)
        _prewarm_scheduled.discard(cache_key)
        existing = _load_cache(cache_key)
        if existing and existing.get("success"):
            return  # already cached by another request
        logger.info("Background pre-warm: fetching Overpass for %s", cache_key)
        data = _fetch_overpass_data(lat, lng, radius_km, lang)
        if data.get("success"):
            _save_cache(cache_key, data)
            logger.info("Background pre-warm complete for %s: %d items", cache_key, data.get("count", 0))

    t = threading.Thread(target=_worker, daemon=True, name=f"overpass-prewarm-{cache_key}")
    t.start()


def enrich_units_with_names(
    units_geojson: dict[str, Any],
    focus_lat: float,
    focus_lng: float,
    focus_name: str,
    radius_km: float,
    lang: str = "en",
) -> dict[str, Any]:
    """
    Fetch Overpass data (cached) and assign real names to each H3 unit.
    Returns updated GeoJSON with name, name_source, and secondary_label properties.
    """
    cache_key = _cache_key(focus_lat, focus_lng, radius_km, lang)
    cached = _load_cache(cache_key)

    if cached and cached.get("success"):
        overpass_data = cached
        logger.info("Place names cache HIT for %s", cache_key)
    else:
        # Single-flight lock prevents duplicate simultaneous Overpass misses for the same coordinates
        with _get_inflight_lock(cache_key):
            cached = _load_cache(cache_key)
            if cached and cached.get("success"):
                overpass_data = cached
                logger.info("Place names cache HIT (after dedup wait) for %s", cache_key)
            else:
                logger.info("Place names cache MISS for %s, fetching Overpass...", cache_key)
                overpass_data = _fetch_overpass_data(focus_lat, focus_lng, radius_km, lang)
                if overpass_data.get("success"):
                    _save_cache(cache_key, overpass_data)
                else:
                    stale = _load_cache(cache_key, allow_stale=True)
                    if stale and stale.get("success"):
                        overpass_data = stale
                        logger.warning("Using stale place-names cache for %s after Overpass failure", cache_key)
                    else:
                        logger.warning(
                            "Overpass fetch failed (%s), running with fallback names only",
                            overpass_data.get("error"),
                        )
                        _prewarm_later(focus_lat, focus_lng, radius_km, lang)

    # Enrich each feature
    for feat in units_geojson.get("features", []):
        props = feat.get("properties", {})
        # H3 cell centroid (use first coord of polygon as approximation)
        coords = feat.get("geometry", {}).get("coordinates", [[]])[0]
        if coords:
            h3_lon = sum(c[0] for c in coords) / len(coords)
            h3_lat = sum(c[1] for c in coords) / len(coords)
        else:
            h3_lon, h3_lat = focus_lng, focus_lat

        naming = name_h3_cell(h3_lat, h3_lon, focus_lat, focus_lng, focus_name, overpass_data, lang)
        props["name"] = naming["name"]
        props["name_source"] = naming["name_source"]

        # Secondary label: always show distance + direction from focus
        dist_km = _haversine_km(h3_lat, h3_lon, focus_lat, focus_lng)
        direction = _direction_label(focus_lat, focus_lng, h3_lat, h3_lon)
        props["secondary_label"] = f"{dist_km:.1f} km {direction} of {focus_name}"

    return {
        "geojson": units_geojson,
        "overpass_success": overpass_data.get("success", False),
        "overpass_elapsed_ms": overpass_data.get("elapsed_ms", 0),
        "overpass_count": overpass_data.get("count", 0),
        "cache_hit": bool(cached),
    }
