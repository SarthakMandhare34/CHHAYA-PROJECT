from fastapi.testclient import TestClient

from app.main import app
from app.pipeline.layer_registry import LAYER_REGISTRY
from app.pipeline.metrics import compute_plantation_plan
from app.scripts.seed import seed

seed()
client = TestClient(app)


def test_plantation_plan_reasoning_and_species():
    plan = compute_plantation_plan(mean_ndvi=0.16, tree_cover_pct=9.0, area_km2=1.0)
    assert plan["area_ha"] == 100.0
    assert plan["plantable_area_ha"] > 0
    assert plan["trees_needed"] > 0
    assert plan["estimated_plantation_cost_inr"] == plan["trees_needed"] * 350
    assert plan["estimated_maintenance_3yr_inr"] == plan["trees_needed"] * 600
    assert len(plan["recommended_species"]) >= 3
    assert "plantable area" in plan["reasoning"].lower()
    assert plan["status"] == "candidate_estimate"


def test_city_wards_geographic_isolation():
    mumbai = client.get("/api/v1/cities/Mumbai/wards?season=summer")
    assert mumbai.status_code == 200
    m_cities = {f["properties"]["city"] for f in mumbai.json()["features"]}
    assert m_cities == {"Mumbai"}

    pune = client.get("/api/v1/cities/Pune/wards?season=summer")
    assert pune.status_code == 200
    p_cities = {f["properties"]["city"] for f in pune.json()["features"]}
    assert p_cities == {"Pune"}


def test_unknown_city_never_falls_back_to_mumbai():
    resp = client.get("/api/v1/cities/Thakurli/summary?season=summer")
    assert resp.status_code == 404
    wards = client.get("/api/v1/cities/Thakurli/wards?season=summer")
    assert wards.status_code == 404


def test_ndvi_layer_registry_palette_and_legend():
    ndvi_cfg = LAYER_REGISTRY["ndvi"]
    assert ndvi_cfg["vis"]["min"] == -0.2
    assert ndvi_cfg["vis"]["max"] == 0.8
    assert len(ndvi_cfg["vis"]["palette"]) == 6
    assert len(ndvi_cfg["legend"]) == 5


def test_lst_layer_registry_palette_and_legend():
    lst_cfg = LAYER_REGISTRY["lst"]
    assert lst_cfg["vis"]["palette"] == [
        "313695",
        "74ADD1",
        "FEE090",
        "FDAE61",
        "F46D43",
        "A50026",
    ]
    assert len(lst_cfg["vis"]["palette"]) == 6
    assert len(lst_cfg["legend"]) == 6


def test_point_inspect_endpoint_returns_ndvi_and_lst(monkeypatch):
    def fake_sample(lat: float, lng: float, period: str = "summer", year=None):
        return {
            "lat": lat,
            "lng": lng,
            "ndvi": 0.421,
            "label": "Healthy vegetation",
            "lst_celsius": 36.4,
            "lst_source": "Landsat 8/9",
            "image_dates": {"start": "2024-03-01", "end": "2024-05-31"},
            "scene_count": 8,
            "confidence": "High",
            "data_source": "Sentinel-2",
        }

    monkeypatch.setattr("app.api.v1.routes.sample_point_environment", fake_sample)
    resp = client.get("/api/v1/point/inspect?lat=19.076&lng=72.865&period=summer")
    assert resp.status_code == 200
    body = resp.json()
    assert body["ndvi"] == 0.421
    assert body["lst_celsius"] == 36.4
    assert body["lst_source"] == "Landsat 8/9"
    assert body["image_dates"] == {"start": "2024-03-01", "end": "2024-05-31"}
