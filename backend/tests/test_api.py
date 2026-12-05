from fastapi.testclient import TestClient

from app.main import app
from app.scripts.seed import seed

seed()
client = TestClient(app)


def test_health():
    resp = client.get("/api/v1/health")
    assert resp.status_code == 200
    assert resp.json()["status"] == "ok"


def test_list_cities():
    resp = client.get("/api/v1/cities")
    assert resp.status_code == 200
    data = resp.json()
    assert len(data["cities"]) >= 1
    assert "meta" in data


def test_city_summary_and_wards():
    summary = client.get("/api/v1/cities/Mumbai/summary?season=summer")
    assert summary.status_code == 200
    assert summary.json()["city_id"] == "Mumbai"

    wards = client.get("/api/v1/cities/Mumbai/wards?season=summer&layer=lst")
    assert wards.status_code == 200
    gj = wards.json()
    assert gj["type"] == "FeatureCollection"
    assert len(gj["features"]) >= 1


def test_method_endpoint():
    resp = client.get("/api/v1/method")
    assert resp.status_code == 200
    assert "priority_weights" in resp.json()
