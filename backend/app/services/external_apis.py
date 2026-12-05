import asyncio
import math
from datetime import datetime, timezone
from typing import Any

import httpx
from cachetools import TTLCache

from app.config import get_settings

settings = get_settings()

_weather_cache: TTLCache = TTLCache(maxsize=256, ttl=900)  # 15 minutes per ~1 km cell
_power_cache: TTLCache = TTLCache(maxsize=64, ttl=settings.cache_ttl_power_sec)
_overpass_cache: TTLCache = TTLCache(maxsize=32, ttl=settings.cache_ttl_overpass_sec)


def weather_cell_key(lat: float, lon: float) -> str:
    """Round coordinates to an approximate 1 km x 1 km integer grid cell (~0.009 deg)."""
    iy = round(lat / 0.009)
    lat_q = iy * 0.009
    lon_step = 0.009 / max(0.2, math.cos(math.radians(lat_q)))
    ix = round(lon / lon_step)
    return f"{iy}:{ix}"


async def fetch_open_meteo_weather(lat: float, lon: float) -> dict[str, Any]:
    key = weather_cell_key(lat, lon)
    if key in _weather_cache:
        return {**_weather_cache[key], "cached": True}

    m_curr: dict[str, Any] = {}
    a_curr: dict[str, Any] = {}
    async with httpx.AsyncClient(timeout=8.0, trust_env=False) as client:
        meteo_res, aq_res = await asyncio.gather(
            client.get(
                "https://api.open-meteo.com/v1/forecast",
                params={"latitude": lat, "longitude": lon, "current": "temperature_2m,relative_humidity_2m"},
            ),
            client.get(
                "https://air-quality-api.open-meteo.com/v1/air-quality",
                params={"latitude": lat, "longitude": lon, "current": "us_aqi,pm2_5"},
            ),
            return_exceptions=True,
        )
        if not isinstance(meteo_res, BaseException) and getattr(meteo_res, "status_code", None) == 200:
            m_curr = meteo_res.json().get("current", {})
        if not isinstance(aq_res, BaseException) and getattr(aq_res, "status_code", None) == 200:
            a_curr = aq_res.json().get("current", {})

    if not m_curr and not a_curr:
        return {
            "air_temp_celsius": None,
            "humidity_pct": None,
            "aqi": None,
            "pm2_5": None,
            "source": "open-meteo",
            "cell_key": key,
            "fetched_at": datetime.now(timezone.utc).isoformat(),
            "cached": False,
            "unavailable": True,
        }

    result = {
        "air_temp_celsius": m_curr.get("temperature_2m"),
        "humidity_pct": m_curr.get("relative_humidity_2m"),
        "aqi": a_curr.get("us_aqi"),
        "pm2_5": a_curr.get("pm2_5"),
        "source": "open-meteo",
        "cell_key": key,
        "fetched_at": datetime.now(timezone.utc).isoformat(),
        "cached": False,
    }
    _weather_cache[key] = result
    return result


async def fetch_nasa_power_series(lat: float, lon: float, start: str, end: str) -> dict[str, Any]:
    key = f"{lat:.2f},{lon:.2f},{start},{end}"
    if key in _power_cache:
        return _power_cache[key]

    async with httpx.AsyncClient(timeout=15.0) as client:
        resp = await client.get(
            "https://power.larc.nasa.gov/api/temporal/daily/point",
            params={
                "parameters": "T2M,PRECTOTCORR",
                "community": "RE",
                "longitude": lon,
                "latitude": lat,
                "start": start.replace("-", ""),
                "end": end.replace("-", ""),
                "format": "JSON",
            },
        )
        resp.raise_for_status()
        data = resp.json().get("properties", {}).get("parameter", {})

    _power_cache[key] = data
    return data


async def geocode_query(q: str) -> list[dict[str, Any]]:
    """Forward to the swappable geocoder (worldwide; no country filter)."""
    from app.services.geocoder import geocode_query as _geocode

    return await _geocode(q)


async def fetch_overpass_vulnerable_sites(city_id: str, bbox: list[float]) -> list[dict[str, Any]]:
    """Fetch schools, hospitals, and elderly-care sites inside bbox [minx, miny, maxx, maxy]."""
    if city_id in _overpass_cache:
        return _overpass_cache[city_id]

    minx, miny, maxx, maxy = bbox
    query = f"""
    [out:json][timeout:25];
    (
      node["amenity"~"school|hospital|social_facility"]({miny},{minx},{maxy},{maxx});
      way["amenity"~"school|hospital|social_facility"]({miny},{minx},{maxy},{maxx});
    );
    out center 200;
    """
    async with httpx.AsyncClient(timeout=30.0) as client:
        resp = await client.post("https://overpass-api.de/api/interpreter", data={"data": query})
        resp.raise_for_status()
        elements = resp.json().get("elements", [])

    sites = []
    for el in elements:
        lat = el.get("lat") or el.get("center", {}).get("lat")
        lon = el.get("lon") or el.get("center", {}).get("lon")
        if lat is None or lon is None:
            continue
        tags = el.get("tags", {})
        sites.append(
            {
                "site_type": tags.get("amenity", "school"),
                "name": tags.get("name"),
                "lat": lat,
                "lon": lon,
            }
        )
    _overpass_cache[city_id] = sites
    return sites
