import argparse
import asyncio
import logging
from datetime import datetime, timezone

import ee
from shapely.geometry import Point, shape

from app.db.models import City, CityMetric, MonthlyTrend, Run, VulnerableSite, Ward, WardMetric
from app.db.session import SessionLocal
from app.pipeline.gee_client import (
    build_landsat_lst_composite,
    build_modis_lst_composite,
    build_s2_ndvi_composite,
    build_worldcover_tree_cover,
    build_worldpop_population,
    init_ee,
    reduce_wards_in_chunks,
)
from app.pipeline.metrics import (
    compute_health_score,
    compute_hotspot_flags,
    compute_priority_scores,
    estimate_trees_needed,
)
from app.pipeline.sentinel1 import build_s1_features_composite, estimate_monsoon_ndvi_with_s1
from app.services.external_apis import fetch_overpass_vulnerable_sites

logger = logging.getLogger(__name__)

SEASON_DATES = {
    "summer": ("2025-03-01", "2025-05-31"),
    "monsoon": ("2025-06-01", "2025-09-30"),
    "winter": ("2025-10-01", "2026-02-28"),
}


def run_city_pipeline(city_id: str, season: str) -> None:
    if season not in SEASON_DATES:
        raise ValueError(f"Unsupported season: {season}")

    start_date, end_date = SEASON_DATES[season]

    with SessionLocal() as db:
        city = db.get(City, city_id)
        if not city:
            raise ValueError(f"City '{city_id}' not found in database. Run seed first.")

        wards = db.query(Ward).filter(Ward.city_id == city_id).all()
        if not wards:
            raise ValueError(f"No wards found for city '{city_id}'.")

        run = Run(
            city_id=city_id,
            season=season,
            period_start=start_date,
            period_end=end_date,
            status="running",
        )
        db.add(run)
        db.commit()
        db.refresh(run)

        try:
            init_ee()
            aoi = ee.Geometry.Rectangle(city.bbox)

            ee_features = [
                ee.Feature(ee.Geometry(w.geometry), {"ward_id": w.id, "area_km2": w.area_km2})
                for w in wards
                if w.geometry
            ]
            wards_fc = ee.FeatureCollection(ee_features)

            if season == "monsoon":
                lst_img = build_modis_lst_composite(aoi, start_date, end_date)
                landsat_count = 0
                lst_source = "modis"
                lst_conf = "estimated"
                try:
                    clear_s2, s2_count = build_s2_ndvi_composite(aoi, "2025-03-01", "2025-05-31")
                    clear_s1 = build_s1_features_composite(aoi, "2025-03-01", "2025-05-31")
                    monsoon_s1 = build_s1_features_composite(aoi, start_date, end_date)
                    s1_fc = estimate_monsoon_ndvi_with_s1(aoi, clear_s1, clear_s2, monsoon_s1, wards_fc).getInfo()
                    ndvi_res = [
                        {"properties": {"ward_id": f["properties"]["ward_id"], "mean": f["properties"].get("mean")}}
                        for f in s1_fc.get("features", [])
                    ]
                    ndvi_source = "s1_estimated"
                except Exception as s1_exc:
                    logger.warning("Sentinel-1 monsoon estimation failed (%s), falling back to S2", s1_exc)
                    ndvi_img, s2_count = build_s2_ndvi_composite(aoi, start_date, end_date)
                    ndvi_res = reduce_wards_in_chunks(ndvi_img, wards_fc, ee.Reducer.mean(), scale=10)
                    ndvi_source = "s2"
            else:
                ndvi_img, s2_count = build_s2_ndvi_composite(aoi, start_date, end_date)
                ndvi_res = reduce_wards_in_chunks(ndvi_img, wards_fc, ee.Reducer.mean(), scale=10)
                ndvi_source = "s2"
                lst_img, landsat_count = build_landsat_lst_composite(aoi, start_date, end_date)
                lst_source = "landsat"
                lst_conf = "high" if landsat_count >= 3 else "medium"

            tree_img = build_worldcover_tree_cover(aoi)
            tree_res = reduce_wards_in_chunks(tree_img, wards_fc, ee.Reducer.mean(), scale=10)
            pop_img = build_worldpop_population(aoi)
            pop_res = reduce_wards_in_chunks(pop_img, wards_fc, ee.Reducer.sum(), scale=100)
            lst_res = reduce_wards_in_chunks(
                lst_img,
                wards_fc,
                ee.Reducer.mean().combine(ee.Reducer.max(), sharedInputs=True),
                scale=30 if lst_source == "landsat" else 1000,
            )

            ndvi_by_id = {f["properties"]["ward_id"]: f["properties"].get("mean") for f in ndvi_res}
            tree_by_id = {f["properties"]["ward_id"]: f["properties"].get("mean") for f in tree_res}
            pop_by_id = {f["properties"]["ward_id"]: f["properties"].get("sum") for f in pop_res}
            lst_by_id = {f["properties"]["ward_id"]: f["properties"] for f in lst_res}

            # Fetch vulnerable sites (schools, hospitals, elderly care) from Overpass (cached weekly)
            vuln_by_id: dict[str, int] = {w.id: 0 for w in wards}
            try:
                sites = asyncio.run(fetch_overpass_vulnerable_sites(city_id, city.bbox))
                ward_shapes = [(w.id, shape(w.geometry)) for w in wards if w.geometry]
                db.query(VulnerableSite).filter(VulnerableSite.ward_id.in_([w.id for w in wards])).delete(synchronize_session=False)
                for s in sites:
                    pt = Point(s["lon"], s["lat"])
                    for wid, wgeom in ward_shapes:
                        if wgeom.contains(pt):
                            vuln_by_id[wid] += 1
                            db.add(
                                VulnerableSite(
                                    ward_id=wid,
                                    site_type=s["site_type"],
                                    name=s.get("name"),
                                    geometry={"type": "Point", "coordinates": [s["lon"], s["lat"]]},
                                )
                            )
                            break
            except Exception as ov_exc:
                logger.warning("Overpass vulnerable sites fetch failed for %s: %s", city_id, ov_exc)

            # Compute rural reference buffer ring LST (2km to 15km outside city bbox)
            rural_ring = aoi.buffer(15000).difference(aoi.buffer(2000))
            rural_stats = lst_img.reduceRegion(reducer=ee.Reducer.mean(), geometry=rural_ring, scale=1000, maxPixels=1e7).getInfo()
            rural_lst_raw = rural_stats.get("LST_C") if rural_stats else None

            valid_wards = [
                w for w in wards
                if lst_by_id.get(w.id, {}).get("mean") is not None and ndvi_by_id.get(w.id) is not None
            ]
            if not valid_wards:
                raise RuntimeError(f"No valid cloud-free satellite pixels found for {city_id} ({season}).")

            lst_vals = [float(lst_by_id[w.id]["mean"]) for w in valid_wards]
            ndvi_vals = [float(ndvi_by_id[w.id]) for w in valid_wards]
            pop_densities = []
            for w in valid_wards:
                wp_pop = pop_by_id.get(w.id)
                if wp_pop is not None:
                    w.population = int(round(float(wp_pop)))
                pop_densities.append(w.population / max(w.area_km2, 0.1))
            vuln_counts = [vuln_by_id.get(w.id, 0) for w in valid_wards]

            hotspots = compute_hotspot_flags(lst_vals, ndvi_vals)
            priorities = compute_priority_scores(lst_vals, ndvi_vals, pop_densities, vuln_counts)

            tree_vals = []
            for idx, w in enumerate(valid_wards):
                l_mean = round(lst_vals[idx], 1)
                l_max = round(float(lst_by_id[w.id].get("max") or l_mean), 1)
                n_mean = round(ndvi_vals[idx], 2)
                raw_tree = tree_by_id.get(w.id)
                tree_pct = round(float(raw_tree), 1) if raw_tree is not None else 0.0
                tree_vals.append(tree_pct)

                db.add(
                    WardMetric(
                        ward_id=w.id,
                        run_id=run.id,
                        season=season,
                        period="seasonal",
                        lst_mean=l_mean,
                        lst_max=l_max,
                        lst_p90=round(l_max, 1),
                        ndvi_mean=n_mean,
                        tree_cover_pct=tree_pct,
                        built_up_pct=round(max(0.0, 100.0 - tree_pct * 2.0), 1),
                        population_density=round(pop_densities[idx], 1),
                        vulnerable_sites=vuln_counts[idx],
                        hotspot=hotspots[idx],
                        priority_score=priorities[idx],
                        trees_needed=estimate_trees_needed(n_mean, w.area_km2),
                        confidence=lst_conf,
                        data_source="s1_estimated" if ndvi_source == "s1_estimated" else lst_source,
                    )
                )

            total_area = sum(max(w.area_km2, 0.01) for w in valid_wards)
            avg_lst = sum(l * max(w.area_km2, 0.01) for l, w in zip(lst_vals, valid_wards)) / total_area
            avg_ndvi = sum(n * max(w.area_km2, 0.01) for n, w in zip(ndvi_vals, valid_wards)) / total_area
            avg_tree = sum(t * max(w.area_km2, 0.01) for t, w in zip(tree_vals, valid_wards)) / total_area
            hotspot_pct = (
                sum(max(w.area_km2, 0.01) for w, h in zip(valid_wards, hotspots) if h) / total_area
            ) * 100.0
            rural_lst_mean = round(float(rural_lst_raw), 1) if rural_lst_raw is not None else round(avg_lst, 1)
            uhi = round(avg_lst - rural_lst_mean, 1) if rural_lst_raw is not None else 0.0
            h_score, h_label, h_comp = compute_health_score(avg_tree, hotspot_pct, avg_ndvi, uhi)

            db.add(
                CityMetric(
                    city_id=city_id,
                    run_id=run.id,
                    season=season,
                    lst_mean=round(avg_lst, 1),
                    rural_lst_mean=rural_lst_mean,
                    uhi_intensity=uhi,
                    ndvi_mean=round(avg_ndvi, 2),
                    hotspot_area_pct=round(hotspot_pct, 1),
                    tree_cover_pct=round(avg_tree, 1),
                    health_score=h_score,
                    health_label=h_label,
                    health_components=h_comp,
                    confidence=lst_conf,
                    data_source=lst_source,
                )
            )

            run.status = "success"
            run.scene_count = s2_count + landsat_count
            city.last_updated = datetime.now(timezone.utc)
            db.commit()
            logger.info("Pipeline completed for %s (%s): %d scenes", city_id, season, run.scene_count)

        except Exception as exc:
            logger.exception("Pipeline failed for %s (%s): %s", city_id, season, exc)
            run.status = "failed"
            db.commit()
            raise


def run_city_trend(city_id: str, year: int = 2025) -> None:
    """Compute and store 12 monthly MODIS LST + Sentinel-2 NDVI points for a city."""
    month_abbr = ["J", "F", "M", "A", "M", "J", "J", "A", "S", "O", "N", "D"]
    month_days = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]

    with SessionLocal() as db:
        city = db.get(City, city_id)
        if not city:
            raise ValueError(f"City '{city_id}' not found.")
        init_ee()
        aoi = ee.Geometry.Rectangle(city.bbox)

        db.query(MonthlyTrend).filter(MonthlyTrend.city_id == city_id).delete()
        for idx in range(12):
            mo = idx + 1
            start_d = f"{year}-{mo:02d}-01"
            end_d = f"{year}-{mo:02d}-{month_days[idx]:02d}"
            modis_img = build_modis_lst_composite(aoi, start_d, end_d)
            lst_stat = modis_img.reduceRegion(ee.Reducer.mean(), aoi, 1000, maxPixels=1e7).getInfo()
            lst_val = lst_stat.get("LST_C") if lst_stat else None
            try:
                s2_img, s2_cnt = build_s2_ndvi_composite(aoi, start_d, end_d)
                ndvi_stat = s2_img.reduceRegion(ee.Reducer.mean(), aoi, 30, maxPixels=1e7).getInfo()
                ndvi_val = ndvi_stat.get("NDVI") if ndvi_stat else None
            except Exception:
                s2_cnt, ndvi_val = 0, None

            db.add(
                MonthlyTrend(
                    city_id=city_id,
                    year_month=f"{year}-{mo:02d}",
                    month_label=month_abbr[idx],
                    ndvi_mean=round(float(ndvi_val), 2) if ndvi_val is not None else None,
                    lst_mean=round(float(lst_val), 1) if lst_val is not None else None,
                    confidence="high" if s2_cnt >= 3 else ("medium" if s2_cnt >= 1 else "estimated"),
                    data_source="modis+s2",
                )
            )
        db.commit()
        logger.info("Stored 12-month MODIS/S2 trend for %s (%d)", city_id, year)


def main() -> None:
    parser = argparse.ArgumentParser(description="CHHAYA Satellite Pipeline CLI")
    sub = parser.add_subparsers(dest="command", required=True)
    run_p = sub.add_parser("run", help="Run pipeline for a city and season")
    run_p.add_argument("--city", required=True, help="City ID (e.g. Mumbai)")
    run_p.add_argument("--season", default="summer", choices=["summer", "monsoon", "winter"])

    trend_p = sub.add_parser("trend", help="Compute 12-month MODIS+S2 trend for a city")
    trend_p.add_argument("--city", required=True, help="City ID (e.g. Mumbai)")
    trend_p.add_argument("--year", type=int, default=2025)

    args = parser.parse_args()
    if args.command == "run":
        run_city_pipeline(args.city, args.season)
    elif args.command == "trend":
        run_city_trend(args.city, args.year)


if __name__ == "__main__":
    main()
