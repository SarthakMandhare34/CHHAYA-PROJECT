import argparse
import json
from pathlib import Path

from app.db.session import Base, SessionLocal, engine
from app.services.boundary_manager import infer_parent_child_relationships, ingest_geojson_boundaries


def main() -> None:
    parser = argparse.ArgumentParser(description="Ingest municipal GeoJSON boundaries into AdminBoundary.")
    parser.add_argument("--file", required=True, help="Path to GeoJSON file (EPSG:4326)")
    parser.add_argument("--level", required=True, choices=["region", "corporation", "ward", "locality"])
    parser.add_argument("--source", default="Municipal Open Data")
    parser.add_argument("--license", default="ODbL")
    parser.add_argument("--date", default="2025-01-01")
    parser.add_argument("--jurisdiction", default="Maharashtra")
    parser.add_argument("--parent-level", default=None, choices=["region", "corporation", "ward"])
    args = parser.parse_args()

    Base.metadata.create_all(bind=engine)
    data = json.loads(Path(args.file).read_text(encoding="utf-8"))
    features = data.get("features", [])
    with SessionLocal() as db:
        res = ingest_geojson_boundaries(
            db=db,
            features=features,
            level=args.level,
            source=args.source,
            license_name=args.license,
            dataset_date=args.date,
            jurisdiction=args.jurisdiction,
        )
        linked = 0
        if args.parent_level:
            linked = infer_parent_child_relationships(db, args.level, args.parent_level)
        print(f"Ingested {res['inserted']} boundaries ({res['flagged']} flagged), linked {linked} to {args.parent_level}.")


if __name__ == "__main__":
    main()
