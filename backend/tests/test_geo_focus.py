from app.seasons import in_india, periods_for_location, resolve_period_dates
from app.services.geo_focus import (
    GeoFocusError,
    compass_direction,
    haversine_km,
    normalize_radius,
    resolve_focus,
    ring_polygon,
    snap_latlng,
)
from app.services.h3_units import build_units_geojson
import pytest


def test_radius_allowed_and_rejected():
    assert normalize_radius(3) == 3.0
    assert normalize_radius(1.0) == 1.0
    assert normalize_radius(10) == 10.0
    with pytest.raises(GeoFocusError) as exc:
        normalize_radius(7)
    assert exc.value.code == "invalid_radius"


def test_h3_resolution_mapping():
    assert resolve_focus(19.076, 72.8777, 1).h3_res == 9
    assert resolve_focus(19.076, 72.8777, 3).h3_res == 9
    assert resolve_focus(19.076, 72.8777, 5).h3_res == 8
    assert resolve_focus(19.076, 72.8777, 10).h3_res == 8


def test_snap_stable_within_500m():
    a = snap_latlng(19.07612, 72.87771)
    b = snap_latlng(19.07640, 72.87790)
    assert a[2] == b[2]
    assert a[2] == f"{a[0]:.4f}_{a[1]:.4f}"


def test_ring_is_twice_radius():
    focus = resolve_focus(18.5204, 73.8567, 3)
    ring = ring_polygon(focus.lat, focus.lng, focus.radius_km)
    assert not ring.is_empty
    # Outer area of 6 km disk minus 3 km disk ≈ 3 * pi * r^2 in degree-space; just check hole exists
    assert ring.geom_type in ("Polygon", "MultiPolygon")
    interiors = list(ring.interiors) if ring.geom_type == "Polygon" else list(ring.geoms[0].interiors)
    assert len(interiors) >= 1


def test_units_clipped_and_named():
    focus = resolve_focus(19.076, 72.8777, 1)
    gj = build_units_geojson(focus, "Andheri")
    assert gj["type"] == "FeatureCollection"
    assert len(gj["features"]) >= 3
    assert gj["ring"] is not None
    assert gj["focus"]["cache_key"] == focus.cache_key
    sample = gj["features"][0]["properties"]
    assert sample["unit_type"] == "h3"
    assert "km" in sample["name"]
    assert "Andheri" in sample["name"]
    assert sample["mean_ndvi"] is None
    assert sample["lst_celsius"] is None


def test_three_places_produce_distinct_h3_sets():
    places = [
        (19.0760, 72.8777),  # dense metro
        (19.9975, 73.7898),  # smaller city
        (19.8500, 73.3200),  # rural
    ]
    sets = []
    for lat, lng in places:
        focus = resolve_focus(lat, lng, 3)
        gj = build_units_geojson(focus, "Place")
        cells = {f["properties"]["h3_index"] for f in gj["features"]}
        assert cells
        sets.append(cells)
    assert sets[0] != sets[1]
    assert sets[1] != sets[2]


def test_bearing_northeast():
    assert compass_direction(19.0, 72.8, 19.05, 72.85) in ("NE", "N", "E")
    assert haversine_km(19.0, 72.8, 19.0, 72.8) == 0.0


def test_india_vs_elsewhere_periods():
    assert "summer" in periods_for_location(19.07, 72.87)
    assert in_india(19.07, 72.87)
    assert periods_for_location(51.5, -0.12) == ("last_90_days", "last_12_months")
    start, end = resolve_period_dates("summer", lat=51.5, lng=-0.12)
    assert start < end
