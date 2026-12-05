"""Swappable geocoder: Nominatim (default) or Photon. Rate-limited, cached."""

from __future__ import annotations

import asyncio
import time
from typing import Any, Protocol

import httpx
from cachetools import TTLCache

from app.config import get_settings
from app.services.geo_focus import snap_latlng

_geocode_cache: TTLCache = TTLCache(maxsize=512, ttl=86400)
_reverse_cache: TTLCache = TTLCache(maxsize=2048, ttl=86400)
_nominatim_lock = asyncio.Lock()
_last_nominatim_call = 0.0


class GeocoderError(RuntimeError):
    def __init__(self, message: str = "Geocoder failed"):
        super().__init__(message)
        self.code = "geocoder_failure"
        self.message = message


class Geocoder(Protocol):
    async def search(self, query: str) -> list[dict[str, Any]]: ...

    async def reverse(self, lat: float, lng: float) -> dict[str, Any] | None: ...


async def _throttle_nominatim() -> None:
    global _last_nominatim_call
    async with _nominatim_lock:
        elapsed = time.monotonic() - _last_nominatim_call
        if elapsed < 1.0:
            await asyncio.sleep(1.0 - elapsed)
        _last_nominatim_call = time.monotonic()


def _short_name(address: dict[str, Any] | None, display_name: str) -> str:
    if address:
        for key in ("suburb", "neighbourhood", "road", "city_district", "town", "village", "city", "county"):
            val = address.get(key)
            if val:
                return str(val)
    return display_name.split(",")[0].strip() if display_name else "Unknown"


_SEARCH_CACHE: dict[str, list[dict[str, Any]]] = {}


class NominatimGeocoder:
    async def search(self, query: str) -> list[dict[str, Any]]:
        q_key = query.strip().lower()
        if q_key in _SEARCH_CACHE:
            return _SEARCH_CACHE[q_key]

        settings = get_settings()
        last_exc: Exception | None = None
        items: list[dict[str, Any]] | None = None
        for attempt in range(3):
            await _throttle_nominatim()
            try:
                async with httpx.AsyncClient(timeout=12.0, trust_env=False) as client:
                    resp = await client.get(
                        "https://nominatim.openstreetmap.org/search",
                        params={"q": query, "format": "json", "addressdetails": 1, "limit": 5},
                        headers={"User-Agent": settings.nominatim_user_agent},
                    )
                    resp.raise_for_status()
                    items = resp.json()
                    break
            except Exception as exc:
                last_exc = exc
                if attempt < 2:
                    await asyncio.sleep(0.5 * (2**attempt))

        if items is None:
            if q_key in _SEARCH_CACHE:
                return _SEARCH_CACHE[q_key]
            detail = str(last_exc).strip() if last_exc else "unknown error"
            raise GeocoderError(
                f"Geocoder unavailable ({type(last_exc).__name__ if last_exc else 'Error'}): {detail or 'request timed out'}"
            ) from last_exc

        results = [
            {
                "name": _short_name(item.get("address"), item.get("display_name", "")),
                "display_name": item.get("display_name", ""),
                "lon": float(item["lon"]),
                "lat": float(item["lat"]),
                "provider": "nominatim",
            }
            for item in items
        ]
        _SEARCH_CACHE[q_key] = results
        return results

    _REVERSE_CACHE: dict[str, dict[str, Any] | None] = {}

    async def reverse(self, lat: float, lng: float) -> dict[str, Any] | None:
        rkey = f"{round(lat, 4)}:{round(lng, 4)}"
        if rkey in self._REVERSE_CACHE and self._REVERSE_CACHE[rkey] is not None:
            return self._REVERSE_CACHE[rkey]
        settings = get_settings()
        await _throttle_nominatim()
        try:
            async with httpx.AsyncClient(timeout=5.0, trust_env=False) as client:
                resp = await client.get(
                    "https://nominatim.openstreetmap.org/reverse",
                    params={
                        "lat": lat,
                        "lon": lng,
                        "format": "json",
                        "zoom": 16,
                        "addressdetails": 1,
                        "accept-language": "en",
                    },
                    headers={"User-Agent": settings.nominatim_user_agent},
                )
                if resp.status_code == 404:
                    return None
                resp.raise_for_status()
                item = resp.json()
        except Exception:
            # Do not permanently cache transient failures
            return None
        display = item.get("display_name", "")
        result = {
            "name": _short_name(item.get("address"), display),
            "display_name": display,
            "lon": lng,
            "lat": lat,
            "provider": "nominatim",
        }
        self._REVERSE_CACHE[rkey] = result
        return result


class PhotonGeocoder:
    async def search(self, query: str) -> list[dict[str, Any]]:
        settings = get_settings()
        try:
            async with httpx.AsyncClient(timeout=10.0, trust_env=False) as client:
                resp = await client.get(
                    "https://photon.komoot.io/api/",
                    params={"q": query, "limit": 5},
                    headers={"User-Agent": settings.nominatim_user_agent},
                )
                resp.raise_for_status()
                feats = resp.json().get("features", [])
        except Exception as exc:
            raise GeocoderError(f"Search failed: {exc}") from exc
        results = []
        for feat in feats:
            props = feat.get("properties", {})
            coords = feat.get("geometry", {}).get("coordinates", [None, None])
            results.append(
                {
                    "name": props.get("name") or props.get("city") or query,
                    "display_name": props.get("city") or props.get("name") or query,
                    "lon": coords[0],
                    "lat": coords[1],
                    "provider": "photon",
                }
            )
        return results

    async def reverse(self, lat: float, lng: float) -> dict[str, Any] | None:
        settings = get_settings()
        try:
            async with httpx.AsyncClient(timeout=8.0, trust_env=False) as client:
                resp = await client.get(
                    "https://photon.komoot.io/reverse",
                    params={"lat": lat, "lon": lng},
                    headers={"User-Agent": settings.nominatim_user_agent},
                )
                resp.raise_for_status()
                feats = resp.json().get("features", [])
        except Exception as exc:
            raise GeocoderError(f"Reverse geocode failed: {exc}") from exc
        if not feats:
            return None
        props = feats[0].get("properties", {})
        parts = [props.get("name") or props.get("street"), props.get("district"), props.get("city"), props.get("state")]
        display = ", ".join(str(p) for p in parts if p)
        return {
            "name": props.get("district") or props.get("name") or props.get("city") or "Unknown",
            "display_name": display,
            "lon": lng,
            "lat": lat,
            "provider": "photon",
        }


def get_geocoder() -> Geocoder:
    provider = get_settings().geocoder_provider.lower()
    if provider == "photon":
        return PhotonGeocoder()
    return NominatimGeocoder()


async def geocode_query(q: str) -> list[dict[str, Any]]:
    norm = q.strip().lower()
    if not norm:
        return []
    if norm in _geocode_cache:
        return _geocode_cache[norm]
    results = await get_geocoder().search(q)
    _geocode_cache[norm] = results
    return results


async def reverse_geocode(lat: float, lng: float) -> dict[str, Any] | None:
    key = f"{round(lat, 4)}:{round(lng, 4)}"
    if key in _reverse_cache:
        return _reverse_cache[key]
    result = await get_geocoder().reverse(lat, lng)
    if result is None:
        try:
            result = await PhotonGeocoder().reverse(lat, lng)
        except Exception:
            result = None
    if result is not None:
        _reverse_cache[key] = result
    return result
