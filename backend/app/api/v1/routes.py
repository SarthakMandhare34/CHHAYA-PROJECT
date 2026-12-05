import csv
import hashlib
import io
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Literal

from fastapi import APIRouter, Body, Depends, HTTPException, Query, Request, Response
from fastapi.responses import StreamingResponse
from sqlalchemy.orm import Session
from titiler.core.factory import TilerFactory

from app.config import get_settings
from app.db.models import AdminBoundary, City, CityMetric, MonthlyTrend, Run, Ward, WardMetric
from app.db.session import get_db
from app.services.analyze_service import analyze_drawn_area
from app.services.boundary_manager import infer_parent_child_relationships, ingest_geojson_boundaries
from app.services.cog_service import COGS_DIR, cog_build_metrics, get_cog_meta, get_cog_status
from app.services.external_apis import fetch_open_meteo_weather
from app.services.geocoder import GeocoderError, geocode_query, reverse_geocode
from app.services.gee_tiles import (
    get_layer_tile_descriptor,
    get_ndvi_tile_payload,
    inspect_point_fast,
    sample_point_environment,
    sample_point_ndvi,
    serve_cached_tile,
)
from app.services.tile_cache import sanitize_key, tile_cache_manager
from app.schemas.api import (
    CitiesResponse,
    CityOut,
    CitySummaryResponse,
    HotspotItem,
    HotspotsResponse,
    MethodResponse,
    PriorityZoneItem,
    PriorityZonesResponse,
    ResponseMeta,
    TrendPoint,
    TrendResponse,
    WardDetailResponse,
)

router = APIRouter(prefix="/api/v1")


def _latest_successful_run(db: Session, city_id: str, season: str) -> tuple[Run | None, bool]:
    latest = (
        db.query(Run)
        .filter(Run.city_id == city_id, Run.season == season)
        .order_by(Run.created_at.desc())
        .first()
    )
    stale = bool(latest and latest.status == "failed")
    if latest and latest.status == "success":
        return latest, False
    good = (
        db.query(Run)
        .filter(Run.city_id == city_id, Run.season == season, Run.status == "success")
        .order_by(Run.created_at.desc())
        .first()
    )
    if not good:
        # Fallback to any successful run for the city
        good = (
            db.query(Run)
            .filter(Run.city_id == city_id, Run.status == "success")
            .order_by(Run.created_at.desc())
            .first()
        )
    return good, stale


def _set_cache_headers(response: Response, key_data: str, max_age: int = 300) -> None:
    etag = hashlib.md5(key_data.encode("utf-8")).hexdigest()
    response.headers["ETag"] = f'"{etag}"'
    response.headers["Cache-Control"] = f"public, max-age={max_age}"


@router.get("/health")
def health(db: Session = Depends(get_db)):
    from app.pipeline.gee_client import get_ee_status

    city_count = db.query(City).count()
    return {
        "status": "ok",
        "cities": city_count,
        "gee": get_ee_status(),
        "timestamp": datetime.now(timezone.utc).isoformat(),
    }


@router.get("/reverse-geocode")
async def api_reverse_geocode(
    lat: float = Query(..., ge=-90.0, le=90.0),
    lng: float = Query(..., ge=-180.0, le=180.0),
):
    result = await reverse_geocode(lat, lng)
    if not result:
        return {"name": None, "display_name": None, "lat": lat, "lng": lng, "provider": None}
    return result


@router.get("/cities", response_model=CitiesResponse)
def list_cities(response: Response, db: Session = Depends(get_db)):
    cities = db.query(City).order_by(City.name).all()
    _set_cache_headers(response, f"cities:{len(cities)}")
    return CitiesResponse(
        meta=ResponseMeta(generated_at=datetime.now(timezone.utc)),
        cities=[
            CityOut(
                id=c.id,
                name=c.name,
                state=c.state,
                centroid=c.centroid,
                bbox=c.bbox,
                zoom=c.zoom,
                last_updated=c.last_updated,
            )
            for c in cities
        ],
    )


@router.get("/cities/{city_id}/summary", response_model=CitySummaryResponse)
def city_summary(
    city_id: str,
    response: Response,
    season: Literal["summer", "monsoon", "winter"] = "summer",
    db: Session = Depends(get_db),
):
    run, stale = _latest_successful_run(db, city_id, season)
    if not run:
        raise HTTPException(status_code=404, detail=f"No data found for city '{city_id}'")
    cm = db.query(CityMetric).filter(CityMetric.city_id == city_id, CityMetric.run_id == run.id).first()
    if not cm:
        raise HTTPException(status_code=404, detail=f"City summary missing for '{city_id}'")

    _set_cache_headers(response, f"summary:{city_id}:{season}:{run.id}")
    return CitySummaryResponse(
        meta=ResponseMeta(
            season=season,
            period_start=run.period_start,
            period_end=run.period_end,
            generated_at=datetime.now(timezone.utc),
            confidence=cm.confidence,
            data_source=cm.data_source,
            stale=stale,
        ),
        city_id=city_id,
        lst_mean=cm.lst_mean,
        rural_lst_mean=cm.rural_lst_mean,
        uhi_intensity=cm.uhi_intensity,
        ndvi_mean=cm.ndvi_mean,
        hotspot_area_pct=cm.hotspot_area_pct,
        tree_cover_pct=cm.tree_cover_pct,
        health_score=cm.health_score,
        health_label=cm.health_label,
        health_components=cm.health_components,
    )


@router.get("/cities/{city_id}/wards")
def city_wards(
    city_id: str,
    response: Response,
    season: Literal["summer", "monsoon", "winter"] = "summer",
    layer: Literal["lst", "ndvi", "hotspot", "priority"] = "lst",
    db: Session = Depends(get_db),
):
    run, stale = _latest_successful_run(db, city_id, season)
    if not run:
        raise HTTPException(status_code=404, detail=f"No data found for city '{city_id}'")

    rows = (
        db.query(Ward, WardMetric)
        .join(WardMetric, Ward.id == WardMetric.ward_id)
        .filter(Ward.city_id == city_id, WardMetric.run_id == run.id)
        .all()
    )
    from app.pipeline.metrics import compute_plantation_plan

    features = []
    for w, m in rows:
        plan = compute_plantation_plan(m.ndvi_mean, m.tree_cover_pct, max(w.area_km2, 0.1))
        features.append(
            {
                "type": "Feature",
                "properties": {
                    "id": w.id,
                    "ward_id": w.id,
                    "city": w.city_id,
                    "unit_type": "ward_boundary",
                    "name": w.name,
                    "lst_celsius": m.lst_mean,
                    "mean_ndvi": m.ndvi_mean,
                    "hotspot": m.hotspot,
                    "priority_score": m.priority_score,
                    "trees_needed": m.trees_needed,
                    "plantation_reasoning": plan["reasoning"],
                    "tree_cover_pct": m.tree_cover_pct,
                    "population_density": m.population_density,
                    "vulnerable_sites": m.vulnerable_sites,
                    "confidence": m.confidence,
                    "data_source": m.data_source,
                },
                "geometry": w.geometry,
            }
        )

    _set_cache_headers(response, f"wards:{city_id}:{season}:{layer}:{run.id}")
    return {
        "type": "FeatureCollection",
        "meta": ResponseMeta(
            season=season,
            period_start=run.period_start,
            period_end=run.period_end,
            generated_at=datetime.now(timezone.utc),
            confidence=rows[0][1].confidence if rows else "high",
            data_source=rows[0][1].data_source if rows else "landsat",
            stale=stale,
        ).model_dump(),
        "features": features,
    }


@router.get("/cities/{city_id}/wards/{ward_id}", response_model=WardDetailResponse)
def ward_detail(
    city_id: str,
    ward_id: str,
    season: Literal["summer", "monsoon", "winter"] = "summer",
    db: Session = Depends(get_db),
):
    run, stale = _latest_successful_run(db, city_id, season)
    if not run:
        raise HTTPException(status_code=404, detail=f"No data found for city '{city_id}'")

    row = (
        db.query(Ward, WardMetric)
        .join(WardMetric, Ward.id == WardMetric.ward_id)
        .filter(Ward.city_id == city_id, Ward.id == ward_id, WardMetric.run_id == run.id)
        .first()
    )
    if not row:
        raise HTTPException(status_code=404, detail=f"Ward '{ward_id}' not found")
    w, m = row
    cm = db.query(CityMetric).filter(CityMetric.city_id == city_id, CityMetric.run_id == run.id).first()
    city_avg_lst = cm.lst_mean if cm else m.lst_mean
    city_avg_ndvi = cm.ndvi_mean if cm else m.ndvi_mean

    delta = round(m.lst_mean - city_avg_lst, 1)
    rec = (
        f"{w.name} is {abs(delta)}°C {'warmer' if delta >= 0 else 'cooler'} than the city average. "
        f"Planting ~{m.trees_needed:,} native shade trees along high-exposure corridors can help close the NDVI gap."
    )
    series: list[dict] = []

    return WardDetailResponse(
        meta=ResponseMeta(
            season=season,
            period_start=run.period_start,
            period_end=run.period_end,
            generated_at=datetime.now(timezone.utc),
            confidence=m.confidence,
            data_source=m.data_source,
            stale=stale,
        ),
        ward_id=w.id,
        name=w.name,
        city_id=w.city_id,
        lst_celsius=m.lst_mean,
        mean_ndvi=m.ndvi_mean,
        hotspot=m.hotspot,
        priority_score=m.priority_score,
        trees_needed=m.trees_needed,
        tree_cover_pct=m.tree_cover_pct,
        population_density=m.population_density,
        vulnerable_sites=m.vulnerable_sites,
        city_avg_lst=city_avg_lst,
        city_avg_ndvi=city_avg_ndvi,
        recommendation=rec,
        series_12m=series,
    )


@router.get("/cities/{city_id}/hotspots/top", response_model=HotspotsResponse)
def top_hotspots(
    city_id: str,
    limit: int = Query(3, ge=1, le=20),
    season: Literal["summer", "monsoon", "winter"] = "summer",
    db: Session = Depends(get_db),
):
    run, stale = _latest_successful_run(db, city_id, season)
    if not run:
        raise HTTPException(status_code=404, detail=f"No data found for city '{city_id}'")

    rows = (
        db.query(Ward, WardMetric)
        .join(WardMetric, Ward.id == WardMetric.ward_id)
        .filter(Ward.city_id == city_id, WardMetric.run_id == run.id)
        .order_by(WardMetric.lst_mean.desc())
        .limit(limit)
        .all()
    )
    return HotspotsResponse(
        meta=ResponseMeta(
            season=season,
            period_start=run.period_start,
            period_end=run.period_end,
            generated_at=datetime.now(timezone.utc),
            confidence=rows[0][1].confidence if rows else "high",
            data_source=rows[0][1].data_source if rows else "landsat",
            stale=stale,
        ),
        items=[
            HotspotItem(
                ward_id=w.id,
                name=w.name,
                lst_celsius=m.lst_mean,
                mean_ndvi=m.ndvi_mean,
                priority_score=m.priority_score,
                trees_needed=m.trees_needed,
                confidence=m.confidence,
                data_source=m.data_source,
            )
            for w, m in rows
        ],
    )


@router.get("/cities/{city_id}/priority-zones")
def priority_zones(
    city_id: str,
    season: Literal["summer", "monsoon", "winter"] = "summer",
    min_score: float = Query(0.0, ge=0.0, le=100.0),
    q: str = Query("", description="Filter by ward name"),
    limit: int = Query(50, ge=1, le=200),
    offset: int = Query(0, ge=0),
    format: Literal["json", "csv"] = "json",
    db: Session = Depends(get_db),
):
    run, stale = _latest_successful_run(db, city_id, season)
    if not run:
        raise HTTPException(status_code=404, detail=f"No data found for city '{city_id}'")

    query = (
        db.query(Ward, WardMetric)
        .join(WardMetric, Ward.id == WardMetric.ward_id)
        .filter(Ward.city_id == city_id, WardMetric.run_id == run.id, WardMetric.priority_score >= min_score)
    )
    if q.strip():
        query = query.filter(Ward.name.ilike(f"%{q.strip()}%"))

    total = query.count()
    rows = query.order_by(WardMetric.priority_score.desc()).offset(offset).limit(limit).all()

    if format == "csv":
        buf = io.StringIO()
        writer = csv.writer(buf)
        writer.writerow(["ward_id", "name", "priority_score", "lst_celsius", "mean_ndvi", "trees_needed", "confidence", "data_source"])
        for w, m in rows:
            writer.writerow([w.id, w.name, m.priority_score, m.lst_mean, m.ndvi_mean, m.trees_needed, m.confidence, m.data_source])
        buf.seek(0)
        return StreamingResponse(
            iter([buf.getvalue()]),
            media_type="text/csv",
            headers={"Content-Disposition": f'attachment; filename="{city_id.lower()}-priority-zones.csv"'},
        )

    return PriorityZonesResponse(
        meta=ResponseMeta(
            season=season,
            period_start=run.period_start,
            period_end=run.period_end,
            generated_at=datetime.now(timezone.utc),
            stale=stale,
        ),
        total=total,
        limit=limit,
        offset=offset,
        items=[
            PriorityZoneItem(
                ward_id=w.id,
                name=w.name,
                priority_score=m.priority_score,
                lst_celsius=m.lst_mean,
                mean_ndvi=m.ndvi_mean,
                trees_needed=m.trees_needed,
                vulnerable_sites=m.vulnerable_sites,
                confidence=m.confidence,
                data_source=m.data_source,
            )
            for w, m in rows
        ],
    )


@router.get("/cities/{city_id}/trend", response_model=TrendResponse)
def city_trend(
    city_id: str,
    months: int = Query(12, ge=3, le=24),
    db: Session = Depends(get_db),
):
    city = db.get(City, city_id)
    if not city:
        raise HTTPException(status_code=404, detail=f"City '{city_id}' not found")
    rows = (
        db.query(MonthlyTrend)
        .filter(MonthlyTrend.city_id == city_id)
        .order_by(MonthlyTrend.year_month.asc())
        .limit(months)
        .all()
    )
    if not rows:
        return TrendResponse(
            meta=ResponseMeta(generated_at=datetime.now(timezone.utc), confidence="unavailable", data_source="none"),
            city_id=city_id,
            available=False,
            note="Historical monthly satellite series unavailable until monthly pipeline runs are stored.",
            points=[],
        )
    valid_points = [
        TrendPoint(
            month=r.month_label,
            ndvi=r.ndvi_mean if r.ndvi_mean is not None else 0.0,
            temp=r.lst_mean if r.lst_mean is not None else 0.0,
            confidence=r.confidence,
            data_source=r.data_source,
        )
        for r in rows
        if r.ndvi_mean is not None and r.lst_mean is not None
    ]
    return TrendResponse(
        meta=ResponseMeta(generated_at=datetime.now(timezone.utc), confidence="medium", data_source="modis+s2"),
        city_id=city_id,
        available=bool(valid_points),
        note=None if valid_points else "No valid monthly observations stored.",
        points=valid_points,
    )


@router.get("/cities/{city_id}/report")
def city_report(
    city_id: str,
    format: Literal["csv", "pdf"] = "csv",
    season: Literal["summer", "monsoon", "winter"] = "summer",
    db: Session = Depends(get_db),
):
    return priority_zones(city_id=city_id, season=season, format="csv", db=db)


@router.get("/method", response_model=MethodResponse)
def method_info():
    settings = get_settings()
    return MethodResponse(
        meta=ResponseMeta(generated_at=datetime.now(timezone.utc)),
        datasets=[
            {"name": "Sentinel-2 SR Harmonized", "id": "COPERNICUS/S2_SR_HARMONIZED", "use": "10m NDVI"},
            {"name": "Landsat 8 & 9 C2 L2", "id": "LANDSAT/LC08/C02/T1_L2 + LC09", "use": "30m Land Surface Temperature"},
            {"name": "MODIS Terra Daily LST", "id": "MODIS/061/MOD11A1", "use": "1km 12-month trend & monsoon fallback"},
            {"name": "Sentinel-1 GRD (SAR)", "id": "COPERNICUS/S1_GRD", "use": "Later stage: monsoon NDVI estimation (not active)"},
            {"name": "WorldPop", "id": "WorldPop/GP/100m/pop", "use": "Population density for priority scoring"},
        ],
        priority_formula="100 * (w_lst * LST_norm + w_ndvi * (1 - NDVI_norm) + w_pop * PopDensity_norm + w_vuln * VulnerableSites_norm)",
        priority_weights={
            "lst": settings.priority_weight_lst,
            "ndvi": settings.priority_weight_ndvi,
            "population_density": settings.priority_weight_pop,
            "vulnerable_sites": settings.priority_weight_vulnerable,
        },
        tree_assumptions={
            "target_ndvi": settings.target_ndvi,
            "canopy_per_tree_m2": settings.canopy_per_tree_m2,
        },
        limitations=[
            "Land surface temperature (LST) measures surface skin temperature, not air temperature.",
            "Monsoon (Jun–Sep) optical scenes are cloud-affected; radar NDVI estimation is not enabled yet. Confidence is lowered and a cloud-limitation notice is shown.",
            "Trees-needed is a planning estimate based on target NDVI and assumed effective canopy per mature tree.",
        ],
    )


@router.get("/cities/{city_id}/weather")
async def city_weather(city_id: str, db: Session = Depends(get_db)):
    city = db.get(City, city_id)
    if not city:
        raise HTTPException(status_code=404, detail=f"City '{city_id}' not found")
    lon, lat = city.centroid
    weather = await fetch_open_meteo_weather(lat=lat, lon=lon)
    return {
        "meta": ResponseMeta(generated_at=datetime.now(timezone.utc), confidence="high", data_source="open-meteo").model_dump(),
        "city_id": city_id,
        **weather,
    }


@router.get("/weather/point")
async def point_weather(
    lat: float = Query(..., ge=-90.0, le=90.0),
    lng: float = Query(..., ge=-180.0, le=180.0),
):
    """Fetch live Open-Meteo weather & AQI for a clicked point (cached per ~1 km cell for 15 minutes)."""
    weather = await fetch_open_meteo_weather(lat=lat, lon=lng)
    return {
        "lat": round(lat, 5),
        "lng": round(lng, 5),
        **weather,
    }


@router.get("/search")
async def search_location(q: str = Query(..., min_length=2, max_length=120)):
    try:
        results = await geocode_query(q)
    except GeocoderError as exc:
        raise HTTPException(status_code=502, detail={"code": "geocoder_failure", "message": exc.message}) from exc
    return {
        "meta": ResponseMeta(
            generated_at=datetime.now(timezone.utc),
            confidence="high",
            data_source="nominatim",
            period=None,
            satellites=["Nominatim"],
        ).model_dump(),
        "query": q,
        "results": results,
    }


@router.get("/reverse")
async def reverse_location(
    lat: float = Query(..., ge=-90.0, le=90.0),
    lng: float = Query(..., ge=-180.0, le=180.0),
):
    try:
        result = await reverse_geocode(lat, lng)
    except GeocoderError as exc:
        raise HTTPException(status_code=502, detail={"code": "geocoder_failure", "message": exc.message}) from exc
    return {
        "meta": ResponseMeta(
            generated_at=datetime.now(timezone.utc),
            confidence="high",
            data_source="nominatim",
            satellites=["Nominatim"],
        ).model_dump(),
        "result": result,
    }


@router.get("/boundaries")
def list_boundaries(
    level: str | None = Query(None),
    parent_id: str | None = Query(None),
    include_geometry: bool = Query(False),
    db: Session = Depends(get_db),
):
    q = db.query(AdminBoundary)
    if level:
        q = q.filter(AdminBoundary.level == level)
    if parent_id:
        q = q.filter(AdminBoundary.parent_id == parent_id)
    rows = q.all()
    items = []
    for r in rows:
        item = {
            "id": r.id,
            "name": r.name,
            "level": r.level,
            "parent_id": r.parent_id,
            "source": r.source,
            "license": r.license,
            "dataset_date": r.dataset_date,
            "jurisdiction": r.jurisdiction,
            "verified": r.verified,
            "overlap_flagged": r.overlap_flagged,
        }
        if include_geometry:
            item["geometry"] = r.geometry
        items.append(item)
    return {"count": len(items), "items": items}


@router.post("/boundaries/ingest")
def ingest_boundaries(payload: dict = Body(...), db: Session = Depends(get_db)):
    features = payload.get("features", [])
    res = ingest_geojson_boundaries(
        db=db,
        features=features,
        level=payload.get("level", "ward"),
        source=payload.get("source", "Municipal Open Data"),
        license_name=payload.get("license", "ODbL"),
        dataset_date=payload.get("dataset_date", "2025-01-01"),
        jurisdiction=payload.get("jurisdiction", "Maharashtra"),
    )
    linked = 0
    if payload.get("parent_level"):
        linked = infer_parent_child_relationships(db, payload.get("level", "ward"), payload["parent_level"])
    return {**res, "linked_to_parent": linked}


@router.post("/analyze")
def analyze_area(
    payload: dict = Body(...),
):
    geometry = payload.get("geometry")
    if not geometry:
        raise HTTPException(status_code=400, detail="Missing GeoJSON geometry")
    return analyze_drawn_area(
        geometry=geometry,
        period=payload.get("period", "summer"),
        compare_buffer_m=int(payload.get("compare_buffer_m", 500)),
        language=payload.get("language", "en"),
    )


@router.get("/tiles/ndvi")
def ndvi_tiles(
    bbox: str | None = Query(None, description="minx,miny,maxx,maxy"),
    lat: float | None = Query(None, ge=-90.0, le=90.0),
    lng: float | None = Query(None, ge=-180.0, le=180.0),
    radius_km: float = Query(15.0, ge=5.0, le=30.0),
    period: str = Query("summer"),
    year: int | None = Query(None),
):
    return get_ndvi_tile_payload(bbox=bbox, lat=lat, lng=lng, radius_km=radius_km, period=period, year=year)


@router.get("/point/ndvi")
def inspect_ndvi_point(
    lat: float = Query(..., ge=-90.0, le=90.0),
    lng: float = Query(..., ge=-180.0, le=180.0),
    period: str = Query("summer"),
    year: int | None = Query(None),
):
    return sample_point_ndvi(lat=lat, lng=lng, period=period, year=year)


@router.get("/point/inspect")
def inspect_environment_point(
    lat: float = Query(..., ge=-90.0, le=90.0),
    lng: float = Query(..., ge=-180.0, le=180.0),
    period: str = Query("summer"),
    year: int | None = Query(None),
):
    return sample_point_environment(lat=lat, lng=lng, period=period, year=year)


@router.get("/tiles")
async def gee_tile_url(
    request: Request,
    lat: float = Query(..., ge=-90.0, le=90.0),
    lon: float = Query(..., ge=-180.0, le=180.0),
    season: str = Query("summer"),
    layer: Literal["lst", "ndvi"] = "lst",
    city_id: str | None = Query(None),
    radius_km: float = Query(3.0),
    db: Session = Depends(get_db),
):
    """Return a cached/COG-backed XYZ tile URL and metadata for pixel-level LST or NDVI."""
    return get_layer_tile_descriptor(
        db=db,
        lat=lat,
        lon=lon,
        season=season,
        layer=layer,
        city_id=city_id,
        base_url=str(request.base_url),
        radius_km=radius_km,
    )


@router.get("/tiles/status")
def tile_cog_status(
    place_key: str = Query(...),
    period: str = Query("summer"),
):
    """Check whether the background high-speed COG build for (place_key, period) is ready."""
    pkey = sanitize_key(place_key)
    per = sanitize_key(period)
    status = get_cog_status(pkey, per)
    meta = get_cog_meta(pkey, per) if status == "ready" else None
    return {"place_key": pkey, "period": per, "cog_status": status, "meta": meta}


@router.get("/tiles/metrics")
def tile_metrics():
    """Return tile cache hit rate, p50/p95 latencies, and COG build status."""
    return {
        **tile_cache_manager.metrics.snapshot(),
        **cog_build_metrics(),
    }


@router.get("/tiles/{place_key}/{period}/{layer}/{z}/{x}/{y}")
async def serve_tile(
    request: Request,
    place_key: str,
    period: str,
    layer: Literal["lst", "ndvi"],
    z: int,
    x: int,
    y: int,
    tile_size: int = Query(512, ge=256, le=512),
    fmt: Literal["webp", "png"] = Query("webp"),
    db: Session = Depends(get_db),
):
    """Cached raster tile endpoint backed by local COG (TiTiler/rio-tiler) and GEE proxy fallback."""
    t0 = time.perf_counter()
    data, etag, cache_status, source_mode, media_type = await serve_cached_tile(
        db=db,
        place_key=place_key,
        period=period,
        layer=layer,
        z=z,
        x=x,
        y=y,
        tile_size=tile_size,
        fmt=fmt,
    )
    if request.headers.get("if-none-match") == etag:
        lat_ms = round((time.perf_counter() - t0) * 1000.0, 2)
        tile_cache_manager.metrics.record("NOT-MODIFIED", lat_ms)
        return Response(
            status_code=304,
            headers={
                "ETag": etag,
                "Cache-Control": "public, max-age=86400, stale-while-revalidate=3600",
                "X-Cache": "NOT-MODIFIED",
                "X-Tile-Source": source_mode,
            },
        )
    lat_ms = round((time.perf_counter() - t0) * 1000.0, 2)
    return Response(
        content=data,
        media_type=media_type,
        headers={
            "ETag": etag,
            "Cache-Control": "public, max-age=86400, stale-while-revalidate=3600",
            "X-Cache": cache_status,
            "X-Tile-Source": source_mode,
            "X-Tile-Latency-Ms": str(lat_ms),
        },
    )


def _safe_cog_path(url: str = Query(..., description="COG filename inside backend/data/cogs")) -> str:
    candidate = (COGS_DIR / Path(url).name).resolve()
    if not str(candidate).startswith(str(COGS_DIR.resolve())) or not candidate.exists():
        raise HTTPException(status_code=404, detail="COG dataset not found")
    return str(candidate)


_titiler_cog = TilerFactory(router_prefix="/api/v1/cog", path_dependency=_safe_cog_path, add_viewer=False)
router.include_router(_titiler_cog.router, prefix="/cog", tags=["COG / TiTiler"])


@router.get("/point")
def point_endpoint(
    lat: float = Query(..., ge=-90.0, le=90.0),
    lng: float | None = Query(None, ge=-180.0, le=180.0),
    lon: float | None = Query(None, ge=-180.0, le=180.0),
    layers: str | None = Query(None),
    period: str | None = Query(None),
    season: Literal["summer", "monsoon", "winter"] = "summer",
    place_id: str | None = Query(None),
    db: Session = Depends(get_db),
):
    """Unified point endpoint: fast hover pixel reading (lng/layers/period) OR 3x3 custom grid (lon/season)."""
    if lng is not None or layers is not None or period is not None:
        target_lng = lng if lng is not None else lon
        if target_lng is None:
            raise HTTPException(status_code=400, detail="Provide lng or lon")
        return inspect_point_fast(
            db=db,
            lat=lat,
            lng=target_lng,
            period=period or season,
            layers=layers or "ndvi,lst",
            place_key=place_id,
        )
    if lon is None:
        raise HTTPException(status_code=400, detail="Provide lon or lng")
    import ee
    from app.pipeline.gee_client import (
        build_landsat_lst_composite,
        build_modis_lst_composite,
        build_s2_ndvi_composite,
        build_worldcover_tree_cover,
        init_ee,
    )
    from app.pipeline.metrics import compute_hotspot_flags, compute_plantation_plan, compute_priority_scores
    from app.pipeline.runner import SEASON_DATES

    start_date, end_date = SEASON_DATES[season]
    step = 0.009  # ~1 km in degrees
    cells = []
    idx = 1
    for dy in (-1, 0, 1):
        for dx in (-1, 0, 1):
            c_lon = lon + dx * step
            c_lat = lat + dy * step
            half = step / 2.0
            ring = [
                [c_lon - half, c_lat - half],
                [c_lon + half, c_lat - half],
                [c_lon + half, c_lat + half],
                [c_lon - half, c_lat + half],
                [c_lon - half, c_lat - half],
            ]
            cells.append((f"grid-{idx}", f"Zone {idx}", ring))
            idx += 1

    try:
        init_ee()
        aoi = ee.Geometry.Rectangle([lon - 1.5 * step, lat - 1.5 * step, lon + 1.5 * step, lat + 1.5 * step])
        fc = ee.FeatureCollection(
            [ee.Feature(ee.Geometry.Polygon([ring]), {"id": cid, "name": cname}) for cid, cname, ring in cells]
        )
        ndvi_img, s2_count = build_s2_ndvi_composite(aoi, start_date, end_date)
        tree_img = build_worldcover_tree_cover(aoi)
        if season == "monsoon":
            lst_img = build_modis_lst_composite(aoi, start_date, end_date)
            lst_source, lst_conf, scale = "modis", "estimated", 1000
        else:
            lst_img, landsat_count = build_landsat_lst_composite(aoi, start_date, end_date)
            lst_source = "landsat"
            lst_conf = "high" if landsat_count >= 3 else "medium"
            scale = 30

        ndvi_res = {f["properties"]["id"]: f["properties"].get("mean") for f in ndvi_img.reduceRegions(fc, ee.Reducer.mean(), 10).getInfo().get("features", [])}
        tree_res = {f["properties"]["id"]: f["properties"].get("mean") for f in tree_img.reduceRegions(fc, ee.Reducer.mean(), 10).getInfo().get("features", [])}
        lst_res = {f["properties"]["id"]: f["properties"].get("mean") for f in lst_img.reduceRegions(fc, ee.Reducer.mean(), scale).getInfo().get("features", [])}
    except Exception as exc:
        raise HTTPException(status_code=503, detail=f"Earth Engine unavailable: {exc}")

    lst_vals = [float(lst_res[cid]) for cid, _, _ in cells if lst_res.get(cid) is not None]
    ndvi_vals = [float(ndvi_res[cid]) for cid, _, _ in cells if ndvi_res.get(cid) is not None]
    if not lst_vals or not ndvi_vals:
        raise HTTPException(status_code=404, detail="No valid cloud-free satellite observations for this area and period.")

    cell_lst = [float(lst_res.get(cid) or 0.0) for cid, _, _ in cells]
    cell_ndvi = [float(ndvi_res.get(cid) or 0.0) for cid, _, _ in cells]
    hotspots = compute_hotspot_flags(cell_lst, cell_ndvi)
    priorities = compute_priority_scores(cell_lst, cell_ndvi, [0.0] * len(cells), [0] * len(cells))

    features = []
    for i, (cid, cname, ring) in enumerate(cells):
        raw_t = tree_res.get(cid)
        t_cov = round(float(raw_t), 1) if raw_t is not None else 0.0
        plan = compute_plantation_plan(cell_ndvi[i], t_cov, 1.0)
        features.append(
            {
                "type": "Feature",
                "properties": {
                    "id": cid,
                    "ward_id": cid,
                    "city": "Custom",
                    "unit_type": "approximate_grid",
                    "name": f"{cname} (1 km grid)",
                    "lst_celsius": round(cell_lst[i], 1),
                    "mean_ndvi": round(cell_ndvi[i], 2),
                    "hotspot": hotspots[i],
                    "priority_score": priorities[i],
                    "trees_needed": plan["trees_needed"],
                    "plantation_reasoning": plan["reasoning"],
                    "tree_cover_pct": t_cov,
                    "population_density": None,
                    "vulnerable_sites": None,
                    "confidence": lst_conf,
                    "data_source": lst_source,
                },
                "geometry": {"type": "Polygon", "coordinates": [ring]},
            }
        )

    return {
        "type": "FeatureCollection",
        "meta": ResponseMeta(
            season=season,
            period_start=start_date,
            period_end=end_date,
            generated_at=datetime.now(timezone.utc),
            confidence=lst_conf,
            data_source=lst_source,
        ).model_dump(),
        "features": features,
    }
