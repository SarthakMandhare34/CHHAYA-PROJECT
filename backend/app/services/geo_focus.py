"""Location-centred focus: radius, snap-to-grid cache keys, circle and ring geometry."""

from __future__ import annotations

import math
from dataclasses import dataclass

from shapely.geometry import Polygon

from app.config import get_settings

ALLOWED_RADII_KM = (1.0, 3.0, 5.0, 10.0)
DEFAULT_RADIUS_KM = 3.0
COMPASS = ("N", "NE", "E", "SE", "S", "SW", "W", "NW")


class GeoFocusError(ValueError):
    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code
        self.message = message


@dataclass(frozen=True)
class Focus:
    lat: float
    lng: float
    radius_km: float
    snapped_lat: float
    snapped_lng: float
    cache_key: str
    h3_res: int


def parse_allowed_radii() -> tuple[float, ...]:
    settings = get_settings()
    raw = getattr(settings, "allowed_radii_km", "1,3,5,10")
    try:
        values = tuple(float(part.strip()) for part in str(raw).split(",") if part.strip())
    except ValueError:
        return ALLOWED_RADII_KM
    return values or ALLOWED_RADII_KM


def normalize_radius(radius_km: float | int | None) -> float:
    allowed = parse_allowed_radii()
    if radius_km is None:
        return float(get_settings().default_radius_km or DEFAULT_RADIUS_KM)
    r = float(radius_km)
    for candidate in allowed:
        if math.isclose(r, candidate, rel_tol=0, abs_tol=0.05):
            return float(candidate)
    raise GeoFocusError(
        "invalid_radius",
        f"Radius must be one of {', '.join(str(int(v) if v.is_integer() else v) for v in allowed)} km.",
    )


def h3_resolution(radius_km: float) -> int:
    settings = get_settings()
    r = normalize_radius(radius_km)
    if r <= 3.0:
        return int(settings.h3_res_small)
    return int(settings.h3_res_large)


def snap_latlng(lat: float, lng: float, meters: float | None = None) -> tuple[float, float, str]:
    """Snap to ~500 m grid for server cache keys. Do not persist raw GPS."""
    if meters is None:
        meters = float(get_settings().snap_meters)
    lat = max(-90.0, min(90.0, float(lat)))
    lng = ((float(lng) + 180.0) % 360.0) - 180.0
    lat_step = meters / 111_320.0
    iy = round(lat / lat_step)
    snapped_lat = round(iy * lat_step, 4)
    lon_step = meters / (111_320.0 * max(0.2, math.cos(math.radians(snapped_lat))))
    ix = round(lng / lon_step)
    snapped_lng = round(ix * lon_step, 4)
    key = f"{snapped_lat:.4f}_{snapped_lng:.4f}"
    return snapped_lat, snapped_lng, key


def resolve_focus(lat: float, lng: float, radius_km: float | int | None = None) -> Focus:
    r = normalize_radius(radius_km)
    slat, slng, key = snap_latlng(lat, lng)
    return Focus(
        lat=float(lat),
        lng=float(lng),
        radius_km=r,
        snapped_lat=slat,
        snapped_lng=slng,
        cache_key=f"{key}_r{int(r)}",
        h3_res=h3_resolution(r),
    )


def _circle_coords(lat: float, lng: float, radius_km: float, n: int = 64) -> list[tuple[float, float]]:
    coords: list[tuple[float, float]] = []
    for i in range(n):
        bearing = 2.0 * math.pi * i / n
        dlat = (radius_km / 111.32) * math.cos(bearing)
        dlng = (radius_km / (111.32 * max(0.2, math.cos(math.radians(lat))))) * math.sin(bearing)
        coords.append((lng + dlng, lat + dlat))
    coords.append(coords[0])
    return coords


def circle_polygon(lat: float, lng: float, radius_km: float) -> Polygon:
    return Polygon(_circle_coords(lat, lng, radius_km))


def ring_polygon(lat: float, lng: float, radius_km: float) -> Polygon:
    outer = circle_polygon(lat, lng, radius_km * 2.0)
    inner = circle_polygon(lat, lng, radius_km)
    return outer.difference(inner)


def circle_bbox(lat: float, lng: float, radius_km: float) -> list[float]:
    dlat = radius_km / 111.32
    dlon = radius_km / (111.32 * max(0.2, math.cos(math.radians(lat))))
    return [
        round(lng - dlon, 4),
        round(lat - dlat, 4),
        round(lng + dlon, 4),
        round(lat + dlat, 4),
    ]


def haversine_km(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    r = 6371.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp = math.radians(lat2 - lat1)
    dl = math.radians(lng2 - lng1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * r * math.asin(min(1.0, math.sqrt(a)))


def compass_direction(lat1: float, lng1: float, lat2: float, lng2: float) -> str:
    dlon = math.radians(lng2 - lng1)
    lat1r, lat2r = math.radians(lat1), math.radians(lat2)
    x = math.sin(dlon) * math.cos(lat2r)
    y = math.cos(lat1r) * math.sin(lat2r) - math.sin(lat1r) * math.cos(lat2r) * math.cos(dlon)
    bearing = (math.degrees(math.atan2(x, y)) + 360.0) % 360.0
    idx = int((bearing + 22.5) // 45) % 8
    return COMPASS[idx]


def distance_and_direction(origin_lat: float, origin_lng: float, lat: float, lng: float) -> tuple[float, str]:
    dist = round(haversine_km(origin_lat, origin_lng, lat, lng), 2)
    return dist, compass_direction(origin_lat, origin_lng, lat, lng)


def polygon_geojson(poly: Polygon) -> dict:
    if poly.is_empty:
        return {"type": "Polygon", "coordinates": []}
    if poly.geom_type == "MultiPolygon":
        largest = max(poly.geoms, key=lambda g: g.area)
        return {"type": "Polygon", "coordinates": [list(largest.exterior.coords)]}
    return {"type": "Polygon", "coordinates": [list(poly.exterior.coords)]}
