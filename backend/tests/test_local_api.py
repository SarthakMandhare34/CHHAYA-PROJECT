from unittest.mock import AsyncMock, patch

from fastapi.testclient import TestClient

from app.main import app
from app.schemas.api import ResponseMeta

client = TestClient(app)

META_KEYS = {
    "period",
    "image_dates",
    "satellites",
    "scene_count",
    "confidence",
    "generated_at",
    "stale",
}


def _assert_meta(payload: dict) -> None:
    meta = payload["meta"] if "meta" in payload else payload
    for key in META_KEYS:
        assert key in meta, f"missing meta.{key}"


@patch("app.api.v1.local_routes.reverse_geocode", new_callable=AsyncMock)
def test_local_units_skeleton(mock_rev):
    mock_rev.return_value = {"name": "Test Suburb"}
    resp = client.get("/api/v1/local/units?lat=19.0760&lng=72.8777&r=3&period=summer")
    assert resp.status_code == 200
    data = resp.json()
    _assert_meta(data)
    assert data["type"] == "FeatureCollection"
    assert len(data["features"]) > 0
    assert data["ring"] is not None
    assert data["focus"]["cache_key"]
    props = data["features"][0]["properties"]
    assert "Test Suburb" in f"{props.get('name', '')} {props.get('secondary_label') or ''}"


@patch("app.api.v1.local_routes.reverse_geocode", new_callable=AsyncMock)
def test_local_summary_and_empty_lists(mock_rev):
    mock_rev.return_value = {"name": "Camp"}
    q = "lat=18.5204&lng=73.8567&r=3&period=summer"
    summary = client.get(f"/api/v1/local/summary?{q}")
    assert summary.status_code == 200
    body = summary.json()
    _assert_meta(body)
    assert body["vs_surroundings"]["ring_radius_km"] == 6.0
    assert body["cache_key"]

    hot = client.get(f"/api/v1/local/hotspots?{q}&limit=5")
    assert hot.status_code == 200
    _assert_meta(hot.json())
    assert isinstance(hot.json()["items"], list)

    zones = client.get(f"/api/v1/local/priority-zones?{q}")
    assert zones.status_code == 200
    _assert_meta(zones.json())
    assert isinstance(zones.json()["items"], list)

    corr = client.get(f"/api/v1/local/correlation?{q}")
    assert corr.status_code == 200
    _assert_meta(corr.json())

    trend = client.get(f"/api/v1/local/trend?{q}&months=12")
    assert trend.status_code == 200
    _assert_meta(trend.json())
    assert isinstance(trend.json()["available"], bool)


def test_invalid_radius():
    resp = client.get("/api/v1/local/units?lat=19.1&lng=72.8&r=7")
    assert resp.status_code == 400
    detail = resp.json()["detail"]
    assert detail["code"] == "invalid_radius"


@patch("app.api.v1.local_routes.get_layer_tile_descriptor")
def test_local_tiles_does_not_require_live_gee(mock_tiles):
    mock_tiles.return_value = {"tile_url": "/api/v1/tiles/x/summer/ndvi/{z}/{x}/{y}", "layer": "ndvi"}
    resp = client.get("/api/v1/local/tiles/ndvi?lat=19.076&lng=72.8777&r=3&period=summer")
    assert resp.status_code == 200
    data = resp.json()
    _assert_meta(data)
    assert data["cache_key"]
    assert mock_tiles.call_args.kwargs["radius_km"] == 3.0
    assert mock_tiles.call_args.kwargs["city_id"] is None


@patch("app.api.v1.routes.geocode_query", new_callable=AsyncMock)
def test_search_accepts_worldwide_results(mock_geo):
    mock_geo.return_value = [
        {"name": "London", "display_name": "London, United Kingdom", "lon": -0.1276, "lat": 51.5074, "provider": "nominatim"}
    ]
    resp = client.get("/api/v1/search?q=London")
    assert resp.status_code == 200
    names = [r["name"] for r in resp.json()["results"]]
    assert "London" in names


@patch("app.services.geocoder.httpx.AsyncClient")
def test_nominatim_search_is_worldwide(mock_client_cls):
    from unittest.mock import AsyncMock, MagicMock
    from app.services.geocoder import NominatimGeocoder

    resp = MagicMock()
    resp.status_code = 200
    resp.raise_for_status = lambda: None
    resp.json.return_value = [
        {"display_name": "London, United Kingdom", "lon": "-0.12", "lat": "51.5", "address": {"city": "London"}}
    ]
    instance = mock_client_cls.return_value.__aenter__.return_value
    instance.get = AsyncMock(return_value=resp)

    import asyncio

    results = asyncio.run(NominatimGeocoder().search("London"))
    params = instance.get.call_args.kwargs.get("params") or instance.get.call_args[1].get("params")
    if params is None:
        params = instance.get.call_args.kwargs["params"]
    assert "countrycodes" not in params
    assert results[0]["name"] == "London"


def test_response_meta_includes_stage1_fields():
    meta = ResponseMeta.model_validate(
        {
            "period": "summer",
            "generated_at": "2026-01-01T00:00:00Z",
            "image_dates": [],
            "satellites": [],
            "scene_count": 0,
            "confidence": "unavailable",
            "stale": False,
        }
    )
    dumped = meta.model_dump()
    for key in META_KEYS:
        assert key in dumped


def test_local_point_gates_official_wards():
    with patch(
        "app.services.gee_tiles.query_cog_point",
        return_value={
            "lat": 19.0756,
            "lng": 72.8659,
            "ndvi": 0.18,
            "ndvi_class": "Sparse",
            "ndvi_color": "#E9D985",
            "lst_celsius": 40.5,
            "confidence": "high",
            "source_mode": "cog_titiler",
        },
    ):
        resp = client.get("/api/v1/local/point?lat=19.0756&lng=72.8659&period=summer")
    assert resp.status_code == 200
    body = resp.json()
    assert body["ndvi"] == 0.18
    assert body["ward"] is None
    assert body["label_note"] == "Latest satellite reading, not live."


def test_stage2_local_metrics_cached(tmp_path, monkeypatch):
    from app.services import local_metrics

    monkeypatch.setattr(local_metrics, "LOCAL_CACHE_DIR", tmp_path)
    local_metrics._MEM_CACHE.clear()

    calls = 0

    def fake_compute(focus, period, units):
        nonlocal calls
        calls += 1
        first_id = units["features"][0]["properties"]["id"]
        return {
            "ndvi_mean": 0.245,
            "lst_mean": 39.2,
            "ndvi_min": 0.05,
            "ndvi_max": 0.58,
            "lst_min": 33.1,
            "lst_max": 44.6,
            "vs_surroundings": {
                "ring_radius_km": 6.0,
                "ndvi_delta": -0.04,
                "lst_delta": 1.3,
                "note": "Focus area is 1.3 °C hotter than and 0.04 less green than its 6 km surroundings.",
            },
            "unit_stats": {first_id: {"mean_ndvi": 0.21, "lst_celsius": 40.1}},
            "satellites": ["Sentinel-2", "Landsat 8/9"],
            "scene_count": 14,
            "image_dates": {"start": "2026-03-01", "end": "2026-05-31"},
            "confidence": "high",
            "data_source": "earth_engine",
        }

    monkeypatch.setattr(local_metrics, "_compute_stage2_from_gee", fake_compute)

    r1 = client.get("/api/v1/local/summary?lat=19.0756&lng=72.8659&r=3&period=summer&name=Dharavi")
    assert r1.status_code == 200
    d1 = r1.json()
    assert d1["ndvi_mean"] == 0.245
    assert d1["lst_mean"] == 39.2
    assert d1["lst_min"] == 33.1
    assert d1["lst_max"] == 44.6
    assert d1["meta"]["confidence"] == "high"
    assert calls == 1

    # Second request for same focus & period must hit cache without calling GEE again
    r2 = client.get("/api/v1/local/units?lat=19.0756&lng=72.8659&r=3&period=summer&name=Dharavi")
    assert r2.status_code == 200
    assert calls == 1
    u0 = r2.json()["features"][0]["properties"]
    assert u0["mean_ndvi"] == 0.21
    assert u0["lst_celsius"] == 40.1


def test_stage2_gee_failure_never_returns_mock_data(tmp_path, monkeypatch):
    from app.services import local_metrics

    monkeypatch.setattr(local_metrics, "LOCAL_CACHE_DIR", tmp_path)
    local_metrics._MEM_CACHE.clear()
    monkeypatch.setattr(local_metrics, "init_ee", lambda: (_ for _ in ()).throw(RuntimeError("GEE timeout")))

    rs = client.get("/api/v1/local/summary?lat=19.0756&lng=72.8659&r=3&period=summer&name=Dharavi")
    assert rs.status_code == 200
    ds = rs.json()
    assert ds["meta"]["confidence"] == "unavailable"
    assert ds["meta"]["data_source"] == "none"
    assert ds["meta"]["scene_count"] == 0
    assert ds["ndvi_mean"] is None
    assert ds["lst_mean"] is None

    ru = client.get("/api/v1/local/units?lat=19.0756&lng=72.8659&r=3&period=summer&name=Dharavi")
    assert ru.status_code == 200
    for feat in ru.json()["features"]:
        assert feat["properties"]["mean_ndvi"] is None
        assert feat["properties"]["lst_celsius"] is None


def test_stage3_hotspot_rule_ring_and_correlation():
    from app.services.local_metrics import classify_hotspots_for_units, compute_local_correlation

    units = [
        {"id": "u1", "name": "Cell 1", "mean_ndvi": 0.45, "lst_celsius": 34.0},
        {"id": "u2", "name": "Cell 2", "mean_ndvi": 0.35, "lst_celsius": 36.0},
        {"id": "u3", "name": "Cell 3", "mean_ndvi": 0.30, "lst_celsius": 37.0},
        {"id": "u4", "name": "Cell 4", "mean_ndvi": 0.12, "lst_celsius": 43.0},
    ]
    classified, share = classify_hotspots_for_units(units, ring_lst=35.0, ring_km=6.0)
    assert share == 0.25
    assert classified[3]["hotspot"] is True
    assert classified[3]["lst_delta_vs_ring"] == 8.0
    assert "43.0 °C" in classified[3]["reason"]

    corr = compute_local_correlation(classified)
    assert corr["r"] is not None and corr["r"] < -0.9
    assert corr["r_squared"] is not None and corr["r_squared"] > 0.85
    assert corr["trend"] is not None


def test_stage4_priority_scoring_and_cooling_guard():
    from app.services.local_metrics import score_priority_units

    units = [
        {"id": "p1", "name": "Zone A", "mean_ndvi": 0.15, "lst_celsius": 43.0, "plantable_ha": 1.0, "population": 500, "vulnerable_sites": 2},
        {"id": "p2", "name": "Zone B", "mean_ndvi": 0.25, "lst_celsius": 39.0, "plantable_ha": 0.5, "population": 100, "vulnerable_sites": 0},
    ]
    # Low R^2 must suppress numeric cooling estimate
    ranked_low = score_priority_units([dict(u) for u in units], pixel_stats={"r_squared": 0.05, "slope": -4.0, "count": 500})
    assert ranked_low[0]["id"] == "p1"
    assert ranked_low[0]["trees_needed"] == 500  # 1.0 ha = 10000 m2 / 20 m2/tree
    assert ranked_low[0]["expected_cooling_c"] is None
    assert "Not enough evidence" in ranked_low[0]["cooling_note"]

    # High R^2 allows empirical estimate
    ranked_high = score_priority_units([dict(u) for u in units], pixel_stats={"r_squared": 0.35, "slope": -8.0, "count": 500})
    assert ranked_high[0]["expected_cooling_c"] == 2.0  # 8.0 * (0.40 - 0.15)


def test_scene_metrics_missing_imagery_and_date_validation():
    # Invalid date format -> 422
    bad = client.get("/api/v1/local/scene-metrics?lat=19.043&lng=72.855&r=3&date=2026-99-99&layer=ndvi")
    assert bad.status_code == 422

    # Mocked missing imagery for a date
    with patch("app.services.scene_service.get_single_date_metrics") as mock_fn:
        mock_fn.return_value = {
            "date": "2026-11-01",
            "layer": "ndvi",
            "satellite": "Sentinel-2",
            "mean": None,
            "min": None,
            "max": None,
            "p90": None,
            "clean_pixel_share": 0.0,
            "confidence": "unavailable",
            "tile_url": None,
            "error": {"code": "no_imagery", "message": "No Sentinel-2 imagery available for 2026-11-01."},
        }
        res = client.get("/api/v1/local/scene-metrics?lat=19.043&lng=72.855&r=3&date=2026-11-01&layer=ndvi")
        assert res.status_code == 200
        body = res.json()
        assert body["tile_url"] is None
        assert body["confidence"] == "unavailable"
        assert body["error"]["code"] == "no_imagery"
