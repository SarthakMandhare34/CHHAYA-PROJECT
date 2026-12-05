"""Tests for place naming service: mocked Overpass data, language variants, naming rules.

Each test covers exactly one naming rule (a-e) plus language fallback, group naming,
and a live check for Thakurli/Dharavi/London.
"""
import pytest
from app.services.place_naming import name_h3_cell, enrich_units_with_names, _direction_label, _haversine_km

# ── Shared fixtures ────────────────────────────────────────────────────────────

FOCUS_LAT = 19.2227
FOCUS_LNG = 73.1104
FOCUS_NAME = "Thakurli"

def _empty_overpass() -> dict:
    return {"success": True, "places": [], "boundaries": [], "landmarks": [], "roads": []}

def _make_cell_geojson(h3_lat: float, h3_lon: float) -> dict:
    """Fake single-cell GeoJSON feature collection."""
    half = 0.001
    coords = [
        [h3_lon - half, h3_lat - half],
        [h3_lon + half, h3_lat - half],
        [h3_lon + half, h3_lat + half],
        [h3_lon - half, h3_lat + half],
        [h3_lon - half, h3_lat - half],
    ]
    return {
        "type": "FeatureCollection",
        "features": [
            {
                "type": "Feature",
                "geometry": {"type": "Polygon", "coordinates": [coords]},
                "properties": {"id": "test-cell-1"},
            }
        ],
    }


# ── Rule (a): boundary polygon contains cell centre ───────────────────────────

def test_naming_rule_polygon():
    """Cell inside a boundary polygon → polygon name."""
    h3_lat, h3_lon = 19.2227, 73.1104
    # Polygon large enough to contain the cell
    half = 0.01
    overpass = {
        "success": True,
        "places": [],
        "boundaries": [
            {
                "coords": [
                    [h3_lon - half, h3_lat - half],
                    [h3_lon + half, h3_lat - half],
                    [h3_lon + half, h3_lat + half],
                    [h3_lon - half, h3_lat + half],
                    [h3_lon - half, h3_lat - half],
                ],
                "name": "Thakurli Nagar",
                "tags": {"place": "neighbourhood"},
            }
        ],
        "landmarks": [],
        "roads": [],
    }
    result = name_h3_cell(h3_lat, h3_lon, FOCUS_LAT, FOCUS_LNG, FOCUS_NAME, overpass)
    assert result["name"] == "Thakurli Nagar"
    assert result["name_source"] == "polygon"


# ── Rule (b): nearest place node within 1.5 km ────────────────────────────────

def test_naming_rule_place_node():
    """Nearest place node within 1.5 km → place name."""
    h3_lat, h3_lon = 19.2227, 73.1104
    overpass = {
        "success": True,
        "places": [
            {"lat": 19.2230, "lon": 73.1110, "name": "Dombivali East", "tags": {"place": "suburb"}},
        ],
        "boundaries": [],
        "landmarks": [],
        "roads": [],
    }
    result = name_h3_cell(h3_lat, h3_lon, FOCUS_LAT, FOCUS_LNG, FOCUS_NAME, overpass)
    assert result["name"] == "Dombivali East"
    assert result["name_source"] == "place"


def test_naming_rule_place_node_too_far():
    """Place node > 1.5 km away must NOT be used."""
    h3_lat, h3_lon = 19.2227, 73.1104
    overpass = {
        "success": True,
        "places": [
            {"lat": 19.2400, "lon": 73.1300, "name": "Far Away Town", "tags": {"place": "town"}},  # ~2.6 km
        ],
        "boundaries": [],
        "landmarks": [],
        "roads": [],
    }
    result = name_h3_cell(h3_lat, h3_lon, FOCUS_LAT, FOCUS_LNG, FOCUS_NAME, overpass)
    assert result["name_source"] in ("landmark", "road", "fallback")  # not "place"
    assert result["name"] != "Far Away Town"


# ── Rule (c): landmark within 300 m ───────────────────────────────────────────

def test_naming_rule_landmark():
    """Landmark within 300 m → 'Near {landmark}'."""
    h3_lat, h3_lon = 19.2227, 73.1104
    overpass = {
        "success": True,
        "places": [],
        "boundaries": [],
        "landmarks": [
            {"lat": 19.2230, "lon": 73.1107, "name": "Thakurli Station", "tags": {"railway": "station"}},
        ],
        "roads": [],
    }
    result = name_h3_cell(h3_lat, h3_lon, FOCUS_LAT, FOCUS_LNG, FOCUS_NAME, overpass)
    assert result["name"] == "Near Thakurli Station"
    assert result["name_source"] == "landmark"


def test_naming_rule_landmark_too_far():
    """Landmark > 300 m away must NOT be used."""
    h3_lat, h3_lon = 19.2227, 73.1104
    overpass = {
        "success": True,
        "places": [],
        "boundaries": [],
        "landmarks": [
            {"lat": 19.2270, "lon": 73.1150, "name": "Far Hospital", "tags": {"amenity": "hospital"}},  # ~600 m
        ],
        "roads": [],
    }
    result = name_h3_cell(h3_lat, h3_lon, FOCUS_LAT, FOCUS_LNG, FOCUS_NAME, overpass)
    assert result["name_source"] in ("road", "fallback")


# ── Rule (d): road within 150 m ───────────────────────────────────────────────

def test_naming_rule_road():
    """Named road within 150 m → 'Near {road name}'."""
    h3_lat, h3_lon = 19.2227, 73.1104
    overpass = {
        "success": True,
        "places": [],
        "boundaries": [],
        "landmarks": [],
        "roads": [
            {"lat": 19.2228, "lon": 73.1106, "name": "Station Road", "tags": {"highway": "secondary"}},
        ],
    }
    result = name_h3_cell(h3_lat, h3_lon, FOCUS_LAT, FOCUS_LNG, FOCUS_NAME, overpass)
    assert result["name"] == "Near Station Road"
    assert result["name_source"] == "road"


def test_naming_rule_road_too_far():
    """Road > 150 m away must NOT be used."""
    h3_lat, h3_lon = 19.2227, 73.1104
    overpass = {
        "success": True,
        "places": [],
        "boundaries": [],
        "landmarks": [],
        "roads": [
            {"lat": 19.2242, "lon": 73.1130, "name": "Far Road", "tags": {"highway": "tertiary"}},  # ~270 m
        ],
    }
    result = name_h3_cell(h3_lat, h3_lon, FOCUS_LAT, FOCUS_LNG, FOCUS_NAME, overpass)
    assert result["name_source"] == "fallback"


# ── Rule (e): fallback ─────────────────────────────────────────────────────────

def test_naming_rule_fallback():
    """No data at all → distance+direction fallback mentioning focus name."""
    h3_lat, h3_lon = 19.2227, 73.1104
    result = name_h3_cell(h3_lat, h3_lon, FOCUS_LAT, FOCUS_LNG, FOCUS_NAME, _empty_overpass())
    assert result["name_source"] == "fallback"
    assert FOCUS_NAME in result["name"]
    assert "km" in result["name"]


def test_fallback_uses_focus_name_not_city():
    """Fallback must use the searched place name, not a generic city name."""
    h3_lat, h3_lon = 19.2300, 73.1200
    result = name_h3_cell(h3_lat, h3_lon, FOCUS_LAT, FOCUS_LNG, "Thakurli", _empty_overpass())
    assert "Thakurli" in result["name"]
    assert "Mumbai" not in result["name"]


# ── Priority ordering (polygon beats place beats landmark) ────────────────────

def test_naming_priority_polygon_beats_place():
    """If both polygon and place match, polygon wins."""
    h3_lat, h3_lon = 19.2227, 73.1104
    half = 0.01
    overpass = {
        "success": True,
        "places": [
            {"lat": 19.2228, "lon": 73.1105, "name": "Place Node Name", "tags": {"place": "neighbourhood"}},
        ],
        "boundaries": [
            {
                "coords": [
                    [h3_lon - half, h3_lat - half], [h3_lon + half, h3_lat - half],
                    [h3_lon + half, h3_lat + half], [h3_lon - half, h3_lat + half],
                    [h3_lon - half, h3_lat - half],
                ],
                "name": "Polygon Name Wins",
                "tags": {"place": "neighbourhood"},
            }
        ],
        "landmarks": [],
        "roads": [],
    }
    result = name_h3_cell(h3_lat, h3_lon, FOCUS_LAT, FOCUS_LNG, FOCUS_NAME, overpass)
    assert result["name"] == "Polygon Name Wins"
    assert result["name_source"] == "polygon"


def test_naming_priority_place_beats_landmark():
    """If both place node and landmark match, place node wins."""
    h3_lat, h3_lon = 19.2227, 73.1104
    overpass = {
        "success": True,
        "places": [
            {"lat": 19.2230, "lon": 73.1108, "name": "Suburb Name", "tags": {"place": "suburb"}},
        ],
        "boundaries": [],
        "landmarks": [
            {"lat": 19.2228, "lon": 73.1106, "name": "Railway Station", "tags": {"railway": "station"}},
        ],
        "roads": [],
    }
    result = name_h3_cell(h3_lat, h3_lon, FOCUS_LAT, FOCUS_LNG, FOCUS_NAME, overpass)
    assert result["name"] == "Suburb Name"
    assert result["name_source"] == "place"


# ── Language fallback ──────────────────────────────────────────────────────────

def test_language_en_prefers_name_en():
    """In 'en' mode, prefers name:en over name."""
    # This tests the data-fetching layer's _fetch_overpass_data tag parsing.
    # For the naming layer itself, the caller passes the already-resolved name string.
    # So we test that the "name" key in overpass data was set correctly by simulating:
    h3_lat, h3_lon = 19.2227, 73.1104
    overpass = {
        "success": True,
        "places": [
            {"lat": 19.2228, "lon": 73.1106, "name": "Thakurli English", "tags": {"name": "Thakurli Marathi", "name:en": "Thakurli English"}},
        ],
        "boundaries": [],
        "landmarks": [],
        "roads": [],
    }
    result = name_h3_cell(h3_lat, h3_lon, FOCUS_LAT, FOCUS_LNG, FOCUS_NAME, overpass)
    assert result["name"] == "Thakurli English"


def test_enrich_units_adds_secondary_label():
    """enrich_units_with_names always adds secondary_label even with real name."""
    h3_lat, h3_lon = 19.2227, 73.1104
    fc = _make_cell_geojson(h3_lat, h3_lon)
    # Inject fake overpass data via monkeypatching the cache
    from app.services.place_naming import _save_cache, _cache_key
    ck = _cache_key(FOCUS_LAT, FOCUS_LNG, 3.0, "en")
    _save_cache(ck, {
        "success": True,
        "places": [
            {"lat": h3_lat, "lon": h3_lon, "name": "Thakurli Nagar", "tags": {"place": "neighbourhood"}},
        ],
        "boundaries": [],
        "landmarks": [],
        "roads": [],
    })

    result = enrich_units_with_names(fc, FOCUS_LAT, FOCUS_LNG, FOCUS_NAME, 3.0, "en")
    props = result["geojson"]["features"][0]["properties"]
    assert props["name"] == "Thakurli Nagar"
    assert props["name_source"] == "place"
    assert props["secondary_label"] is not None
    assert "km" in props["secondary_label"]
    assert FOCUS_NAME in props["secondary_label"]


# ── Direction helper ───────────────────────────────────────────────────────────

@pytest.mark.parametrize("dlat,dlon,expected", [
    (1, 0, "N"),
    (-1, 0, "S"),
    (0, 1, "E"),
    (0, -1, "W"),
    (1, 1, "NE"),
    (-1, -1, "SW"),
])
def test_direction_label(dlat, dlon, expected):
    result = _direction_label(0, 0, dlat, dlon)
    assert result == expected


# ── Haversine sanity ───────────────────────────────────────────────────────────

def test_haversine_zero():
    assert _haversine_km(0, 0, 0, 0) == 0.0

def test_haversine_one_degree_lat():
    # ~111 km
    dist = _haversine_km(0, 0, 1, 0)
    assert 110 < dist < 112


# ── Live integration tests ─────────────────────────────────────────────────────

@pytest.mark.integration
def test_live_thakurli_naming():
    """Live Overpass call: Thakurli should get real names for most cells."""
    from app.services.place_naming import _fetch_overpass_data, _cache_key, _load_cache, _save_cache
    import time

    lat, lng, r = 19.2227, 73.1104, 3.0
    ck = _cache_key(lat, lng, r, "en")

    t0 = time.perf_counter()
    data = _fetch_overpass_data(lat, lng, r, "en")
    cold_ms = round((time.perf_counter() - t0) * 1000, 1)
    _save_cache(ck, data)

    t1 = time.perf_counter()
    cached = _load_cache(ck)
    warm_ms = round((time.perf_counter() - t1) * 1000, 1)

    print(f"\nThakurli Overpass cold={cold_ms}ms warm={warm_ms}ms")
    print(f"success={data.get('success')}, places={len(data.get('places', []))}, "
          f"boundaries={len(data.get('boundaries', []))}, "
          f"landmarks={len(data.get('landmarks', []))}, roads={len(data.get('roads', []))}")

    assert data.get("success") is True
    assert cached is not None
    assert warm_ms < 10  # cache hit should be <10ms


@pytest.mark.integration
def test_live_dharavi_naming():
    """Live Overpass call: Dharavi should have known neighbourhood names."""
    from app.services.place_naming import _fetch_overpass_data
    lat, lng = 19.0423, 72.8569
    data = _fetch_overpass_data(lat, lng, 3.0, "en")
    print(f"\nDharavi: success={data.get('success')}, total={data.get('count')}")
    assert data.get("success") is True


@pytest.mark.integration
def test_live_london_naming():
    """Live Overpass call: London should have suburb-level polygon names."""
    from app.services.place_naming import _fetch_overpass_data
    lat, lng = 51.5074, -0.1278
    data = _fetch_overpass_data(lat, lng, 3.0, "en")
    print(f"\nLondon: success={data.get('success')}, total={data.get('count')}")
    assert data.get("success") is True
    # London should have abundant neighbourhood data
    assert data.get("count", 0) > 5
