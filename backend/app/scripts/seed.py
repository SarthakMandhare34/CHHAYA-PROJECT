import json
from datetime import datetime, timezone
from pathlib import Path

from app.db.models import City, CityMetric, Run, Ward, WardMetric
from app.db.session import Base, SessionLocal, engine

BOUNDARIES_DIR = Path(__file__).resolve().parents[2] / "data" / "boundaries"
FRONTEND_GEOJSON = Path(__file__).resolve().parents[3] / "frontend" / "public" / "data" / "wards.geojson"

CITY_META = {
    "Mumbai": {
        "name": "Mumbai",
        "state": "Maharashtra",
        "centroid": [72.865, 19.076],
        "bbox": [72.775, 18.89, 72.99, 19.27],
        "zoom": 10.6,
        "health_score": 58,
        "health_label": "Needs attention",
    },
    "Pune": {
        "name": "Pune",
        "state": "Maharashtra",
        "centroid": [73.8567, 18.5404],
        "bbox": [73.75, 18.42, 73.98, 18.66],
        "zoom": 11.1,
        "health_score": 66,
        "health_label": "Needs attention",
    },
    "Bengaluru": {
        "name": "Bengaluru",
        "state": "Karnataka",
        "centroid": [77.5946, 12.9716],
        "bbox": [77.46, 12.83, 77.78, 13.14],
        "zoom": 10.9,
        "health_score": 64,
        "health_label": "Needs attention",
    },
}


def ensure_mumbai_boundary_file() -> None:
    BOUNDARIES_DIR.mkdir(parents=True, exist_ok=True)
    mumbai_file = BOUNDARIES_DIR / "mumbai.geojson"
    if not mumbai_file.exists() and FRONTEND_GEOJSON.exists():
        data = json.loads(FRONTEND_GEOJSON.read_text(encoding="utf-8"))
        mumbai_features = [f for f in data.get("features", []) if f["properties"].get("city") == "Mumbai"]
        mumbai_file.write_text(
            json.dumps({"type": "FeatureCollection", "features": mumbai_features}, indent=2),
            encoding="utf-8",
        )


def seed() -> None:
    Base.metadata.create_all(bind=engine)
    ensure_mumbai_boundary_file()

    if not FRONTEND_GEOJSON.exists():
        raise FileNotFoundError(f"Seed GeoJSON not found at {FRONTEND_GEOJSON}")

    data = json.loads(FRONTEND_GEOJSON.read_text(encoding="utf-8"))
    features = data.get("features", [])

    with SessionLocal() as db:
        now = datetime.now(timezone.utc)
        for city_id, meta in CITY_META.items():
            city = db.get(City, city_id)
            if not city:
                city = City(
                    id=city_id,
                    name=meta["name"],
                    state=meta["state"],
                    centroid=meta["centroid"],
                    bbox=meta["bbox"],
                    zoom=meta["zoom"],
                    last_updated=now,
                )
                db.add(city)
        db.flush()

        for feat in features:
            props = feat["properties"]
            ward_id = props["id"]
            if not db.get(Ward, ward_id):
                db.add(
                    Ward(
                        id=ward_id,
                        city_id=props["city"],
                        name=props["name"],
                        population=45000,
                        area_km2=3.5,
                        geometry=feat["geometry"],
                    )
                )
        db.flush()

        # Seed one initial run per city for summer if no runs exist
        for city_id, meta in CITY_META.items():
            existing_run = db.query(Run).filter(Run.city_id == city_id).first()
            if existing_run:
                continue

            run = Run(
                city_id=city_id,
                season="summer",
                period_start="2025-03-01",
                period_end="2025-05-31",
                status="success",
                scene_count=8,
                image_dates=["2025-03-14", "2025-04-02", "2025-05-11"],
            )
            db.add(run)
            db.flush()

            city_features = [f for f in features if f["properties"]["city"] == city_id]
            for feat in city_features:
                p = feat["properties"]
                db.add(
                    WardMetric(
                        ward_id=p["id"],
                        run_id=run.id,
                        season="summer",
                        period="seasonal",
                        lst_mean=p["lst_celsius"],
                        lst_max=round(p["lst_celsius"] + 2.4, 1),
                        lst_p90=round(p["lst_celsius"] + 1.5, 1),
                        ndvi_mean=p["mean_ndvi"],
                        tree_cover_pct=p["tree_cover_pct"],
                        built_up_pct=max(5.0, round(100.0 - p["tree_cover_pct"] * 2.2, 1)),
                        population_density=12850.0,
                        vulnerable_sites=4 if p["hotspot"] else 2,
                        hotspot=p["hotspot"],
                        priority_score=p["priority_score"],
                        trees_needed=p["trees_needed"],
                        confidence="high",
                        data_source="landsat",
                    )
                )

            avg_lst = sum(f["properties"]["lst_celsius"] for f in city_features) / max(1, len(city_features))
            avg_ndvi = sum(f["properties"]["mean_ndvi"] for f in city_features) / max(1, len(city_features))
            avg_tree = sum(f["properties"]["tree_cover_pct"] for f in city_features) / max(1, len(city_features))
            hotspot_pct = (
                sum(1 for f in city_features if f["properties"]["hotspot"]) / max(1, len(city_features))
            ) * 100.0

            db.add(
                CityMetric(
                    city_id=city_id,
                    run_id=run.id,
                    season="summer",
                    lst_mean=round(avg_lst, 1),
                    rural_lst_mean=round(avg_lst - 3.4, 1),
                    uhi_intensity=3.4,
                    ndvi_mean=round(avg_ndvi, 2),
                    hotspot_area_pct=round(hotspot_pct, 1),
                    tree_cover_pct=round(avg_tree, 1),
                    health_score=meta["health_score"],
                    health_label=meta["health_label"],
                    health_components={
                        "tree_cover_score": round(min(100.0, (avg_tree / 33.0) * 100.0), 1),
                        "hotspot_score": round(max(0.0, 100.0 - hotspot_pct * 2.0), 1),
                        "ndvi_score": round(avg_ndvi * 100.0, 1),
                        "uhi_score": 66.0,
                    },
                    confidence="high",
                    data_source="landsat",
                )
            )

        db.commit()
        print("Seeded CHHAYA database with cities, wards, and initial summer metrics.")


if __name__ == "__main__":
    seed()
