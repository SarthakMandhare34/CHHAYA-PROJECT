from fastapi.testclient import TestClient

from app.db.models import AdminBoundary
from app.db.session import Base, SessionLocal, engine
from app.main import app
from app.scripts.seed import seed
from app.services.boundary_manager import infer_parent_child_relationships, ingest_geojson_boundaries

seed()
client = TestClient(app)


def test_trend_unavailable_no_synthetic_data():
    resp = client.get("/api/v1/cities/Mumbai/trend")
    assert resp.status_code == 200
    body = resp.json()
    assert body["available"] is False
    assert body["points"] == []


def test_ward_detail_no_synthetic_series():
    resp = client.get("/api/v1/cities/Mumbai/wards/m-01")
    assert resp.status_code == 200
    assert resp.json()["series_12m"] == []


def test_kdmc_boundary_isolation_from_mumbai():
    Base.metadata.create_all(bind=engine)
    with SessionLocal() as db:
        db.query(AdminBoundary).delete()
        db.commit()
        ingest_geojson_boundaries(
            db,
            [
                {
                    "type": "Feature",
                    "properties": {"id": "kdmc", "name": "KDMC"},
                    "geometry": {"type": "Polygon", "coordinates": [[[73.05, 19.20], [73.15, 19.20], [73.15, 19.28], [73.05, 19.28], [73.05, 19.20]]]},
                },
                {
                    "type": "Feature",
                    "properties": {"id": "bmc", "name": "Mumbai BMC"},
                    "geometry": {"type": "Polygon", "coordinates": [[[72.77, 18.89], [72.99, 18.89], [72.99, 19.27], [72.77, 19.27], [72.77, 18.89]]]},
                },
            ],
            "corporation",
            "Test",
            "ODbL",
            "2025-01-01",
            "Maharashtra",
        )
        ingest_geojson_boundaries(
            db,
            [
                {
                    "type": "Feature",
                    "properties": {"id": "thakurli", "name": "Thakurli"},
                    "geometry": {"type": "Polygon", "coordinates": [[[73.09, 19.22], [73.11, 19.22], [73.11, 19.24], [73.09, 19.24], [73.09, 19.22]]]},
                },
                {
                    "type": "Feature",
                    "properties": {"id": "dongri", "name": "Dongri"},
                    "geometry": {"type": "Polygon", "coordinates": [[[72.83, 18.95], [72.85, 18.95], [72.85, 18.97], [72.83, 18.97], [72.83, 18.95]]]},
                },
            ],
            "locality",
            "Test",
            "ODbL",
            "2025-01-01",
            "Maharashtra",
        )
        infer_parent_child_relationships(db, "locality", "corporation")

    r = client.get("/api/v1/boundaries?level=locality&parent_id=kdmc")
    assert r.status_code == 200
    names = [x["name"] for x in r.json()["items"]]
    assert names == ["Thakurli"]
    assert "Dongri" not in names
