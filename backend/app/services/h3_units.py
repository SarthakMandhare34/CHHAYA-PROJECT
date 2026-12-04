"""H3 analysis units clipped to a focus circle."""

from __future__ import annotations

from typing import Any

import h3
from shapely.geometry import Polygon, mapping

from app.services.geo_focus import (
    Focus,
    circle_polygon,
    distance_and_direction,
    polygon_geojson,
    ring_polygon,
)


def _cell_polygon(cell: str) -> Polygon:
    boundary = h3.cell_to_boundary(cell)
    # h3 v4 returns (lat, lng); GeoJSON/Shapely want (lng, lat)
    coords = [(lng, lat) for lat, lng in boundary]
    if coords[0] != coords[-1]:
        coords.append(coords[0])
    return Polygon(coords)


def _cell_centre(cell: str) -> tuple[float, float]:
    lat, lng = h3.cell_to_latlng(cell)
    return float(lat), float(lng)


def _polyfill(disk: Polygon, res: int) -> list[str]:
    geo = mapping(disk)
    try:
        cells = h3.geo_to_cells(geo, res)
    except Exception:
        cells = h3.polygon_to_cells(h3.LatLngPoly([(lat, lng) for lng, lat in disk.exterior.coords[:-1]]), res)
    return list(cells)


def unit_display_name(distance_km: float, direction: str, focus_name: str | None) -> str:
    dist_label = f"{distance_km:.1f} km {direction}"
    if focus_name:
        return f"{dist_label} of {focus_name}"
    return dist_label


def build_units_geojson(
    focus: Focus,
    focus_name: str | None = None,
) -> dict[str, Any]:
    disk = circle_polygon(focus.lat, focus.lng, focus.radius_km)
    ring = ring_polygon(focus.lat, focus.lng, focus.radius_km)
    cells = _polyfill(disk, focus.h3_res)
    features: list[dict[str, Any]] = []

    for cell in cells:
        hex_poly = _cell_polygon(cell)
        clipped = hex_poly.intersection(disk)
        if clipped.is_empty or clipped.area <= 0:
            continue
        if clipped.geom_type == "GeometryCollection":
            polys = [g for g in clipped.geoms if g.geom_type in ("Polygon", "MultiPolygon") and not g.is_empty]
            if not polys:
                continue
            clipped = max(polys, key=lambda g: g.area)
        if clipped.geom_type == "MultiPolygon":
            clipped = max(clipped.geoms, key=lambda g: g.area)
        if clipped.geom_type != "Polygon":
            continue

        clat, clng = _cell_centre(cell)
        dist, direction = distance_and_direction(focus.lat, focus.lng, clat, clng)
        name = unit_display_name(dist, direction, focus_name)
        geom = mapping(clipped)
        features.append(
            {
                "type": "Feature",
                "properties": {
                    "id": cell,
                    "h3_index": cell,
                    "city": "local",
                    "name": name,
                    "unit_type": "h3",
                    "distance_km": dist,
                    "direction": direction,
                    "h3_res": focus.h3_res,
                    "lst_celsius": None,
                    "mean_ndvi": None,
                    "hotspot": False,
                    "priority_score": None,
                    "trees_needed": None,
                    "tree_cover_pct": None,
                    "rank": None,
                },
                "geometry": geom,
            }
        )

    features.sort(key=lambda f: f["properties"]["distance_km"])
    return {
        "type": "FeatureCollection",
        "features": features,
        "focus": {
            "lat": round(focus.lat, 4),
            "lng": round(focus.lng, 4),
            "snapped_lat": focus.snapped_lat,
            "snapped_lng": focus.snapped_lng,
            "radius_km": focus.radius_km,
            "h3_res": focus.h3_res,
            "cache_key": focus.cache_key,
            "name": focus_name,
        },
        "ring": polygon_geojson(ring) if not ring.is_empty else None,
        "circle": polygon_geojson(disk),
    }
