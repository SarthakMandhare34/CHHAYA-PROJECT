from typing import Any

from shapely.geometry import shape
from sqlalchemy.orm import Session

from app.db.models import AdminBoundary


def ingest_geojson_boundaries(
    db: Session,
    features: list[dict[str, Any]],
    level: str,
    source: str,
    license_name: str,
    dataset_date: str,
    jurisdiction: str,
) -> dict[str, int]:
    """Ingest GeoJSON features into AdminBoundary, flagging invalid or overlapping geometries."""
    inserted = 0
    flagged = 0
    existing_geoms = []

    for row in db.query(AdminBoundary).filter(AdminBoundary.level == level).all():
        if row.geometry:
            existing_geoms.append((row.id, shape(row.geometry)))

    for idx, feat in enumerate(features):
        props = feat.get("properties", {})
        geom_dict = feat.get("geometry")
        if not geom_dict:
            continue
        geom = shape(geom_dict)
        bid = str(props.get("id") or props.get("ward_id") or f"{level}-{jurisdiction.lower()}-{idx}")
        name = str(props.get("name") or bid)

        overlap = not geom.is_valid
        if not overlap:
            for eid, egeom in existing_geoms:
                if eid != bid and egeom.is_valid and geom.intersects(egeom):
                    inter_area = geom.intersection(egeom).area
                    if geom.area > 0 and (inter_area / geom.area) > 0.05:
                        overlap = True
                        break
        if overlap:
            flagged += 1

        existing = db.get(AdminBoundary, bid)
        if existing:
            existing.name = name
            existing.geometry = geom_dict
            existing.overlap_flagged = overlap
            existing.source = source
            existing.license = license_name
            existing.dataset_date = dataset_date
            existing.jurisdiction = jurisdiction
        else:
            db.add(
                AdminBoundary(
                    id=bid,
                    name=name,
                    level=level,
                    source=source,
                    license=license_name,
                    dataset_date=dataset_date,
                    jurisdiction=jurisdiction,
                    verified=False,
                    overlap_flagged=overlap,
                    geometry=geom_dict,
                )
            )
            inserted += 1
        existing_geoms.append((bid, geom))

    db.commit()
    return {"inserted": inserted, "flagged": flagged}


def infer_parent_child_relationships(db: Session, child_level: str, parent_level: str) -> int:
    """Automatically link child boundaries to parent boundaries via spatial containment/intersection."""
    parents = [(p.id, shape(p.geometry)) for p in db.query(AdminBoundary).filter(AdminBoundary.level == parent_level).all() if p.geometry]
    children = db.query(AdminBoundary).filter(AdminBoundary.level == child_level).all()

    linked = 0
    for child in children:
        if not child.geometry:
            continue
        cgeom = shape(child.geometry)
        centroid = cgeom.centroid
        matched_parent = None
        for pid, pgeom in parents:
            if pgeom.contains(centroid):
                matched_parent = pid
                break
        if not matched_parent:
            best_area = 0.0
            for pid, pgeom in parents:
                if cgeom.intersects(pgeom):
                    area = cgeom.intersection(pgeom).area
                    if area > best_area:
                        best_area = area
                        matched_parent = pid
        if matched_parent:
            child.parent_id = matched_parent
            child.verified = False  # Inferred spatially, not officially verified
            linked += 1

    db.commit()
    return linked
