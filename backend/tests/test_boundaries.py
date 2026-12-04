from app.db.models import AdminBoundary
from app.db.session import Base, SessionLocal, engine
from app.services.boundary_manager import infer_parent_child_relationships, ingest_geojson_boundaries


def test_boundary_ingest_and_spatial_inference():
    Base.metadata.create_all(bind=engine)
    with SessionLocal() as db:
        db.query(AdminBoundary).delete()
        db.commit()

        corp = [
            {
                "type": "Feature",
                "properties": {"id": "kdmc", "name": "KDMC"},
                "geometry": {"type": "Polygon", "coordinates": [[[73.05, 19.20], [73.15, 19.20], [73.15, 19.28], [73.05, 19.28], [73.05, 19.20]]]},
            }
        ]
        locs = [
            {
                "type": "Feature",
                "properties": {"id": "thakurli", "name": "Thakurli"},
                "geometry": {"type": "Polygon", "coordinates": [[[73.09, 19.22], [73.11, 19.22], [73.11, 19.24], [73.09, 19.24], [73.09, 19.22]]]},
            }
        ]
        ingest_geojson_boundaries(db, corp, "corporation", "OSM", "ODbL", "2025-01-01", "Maharashtra")
        ingest_geojson_boundaries(db, locs, "locality", "OSM", "ODbL", "2025-01-01", "Maharashtra")
        linked = infer_parent_child_relationships(db, "locality", "corporation")

        assert linked == 1
        thakurli = db.get(AdminBoundary, "thakurli")
        assert thakurli is not None
        assert thakurli.parent_id == "kdmc"
        assert thakurli.verified is False
