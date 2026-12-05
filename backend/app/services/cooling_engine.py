"""Groq-Powered Alternative Urban Cooling Recommendation Engine.

Strict separation of responsibilities:
- Backend / GIS / Models compute all satellite indices (LST, NDVI, NDMI, NDWI, BSI),
  land cover & building footprint metrics, road/amenity context, Plantation Suitability Score,
  Urban Cooling Priority Score, constraints, and missing/unverified parameter lists.
- Existing Groq LLM integration (_call_groq_chat in app.services.ai_interpreter)
  interprets ONLY the structured backend assessment to rank practical ground-level
  and alternative urban cooling interventions with strict Pydantic schema validation
  and deterministic rule-based fallback.
"""

from __future__ import annotations

import json
import logging
import math
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Literal

import ee
from cachetools import TTLCache
from pydantic import BaseModel, Field

from app.pipeline.gee_client import init_ee, with_retry
from app.seasons import resolve_period_dates
from app.services.ai_interpreter import (
    CHAAYA_DOMAIN_TRAINING,
    _call_groq_chat,
    _extract_json_object,
    strip_links_and_html,
)
from app.services.geo_focus import Focus, circle_polygon
from app.services.h3_units import build_units_geojson
from app.services.local_metrics import LOCAL_CACHE_DIR, get_local_stage2_stats
from app.services.place_naming import (
    _cache_key as place_cache_key,
    _fetch_overpass_data,
    _load_cache as load_place_cache,
    _save_cache as save_place_cache,
)

logger = logging.getLogger(__name__)

_GIS_MEM_CACHE: TTLCache = TTLCache(maxsize=128, ttl=3600)
_RECOMMENDATION_CACHE: TTLCache = TTLCache(maxsize=128, ttl=1800)


class RecommendedIntervention(BaseModel):
    name: str
    category: str = "Urban Cooling"
    priority: Literal["High", "Medium", "Low"]
    feasibility: str
    reason: str
    problem_addressed: str
    requirements: list[str] = Field(default_factory=list)
    water_requirements: str
    estimated_cost: str | None = None
    maintenance: str
    expected_benefits: str
    evidence_limitations: str
    validation_required: bool = True
    field_verification: list[str] = Field(default_factory=list)


class _LLMCoolingOutput(BaseModel):
    location: str
    cooling_priority_score: int = Field(ge=0, le=100)
    plantation_suitability_score: int = Field(ge=0, le=100)
    overall_assessment: str
    recommended_interventions: list[RecommendedIntervention] = Field(min_length=1, max_length=8)
    missing_information: list[str] = Field(default_factory=list)
    next_actions: list[str] = Field(default_factory=list)


class CoolingRecommendationResponse(BaseModel):
    location: str
    scope: Literal["neighborhood", "priority_zone"]
    cooling_priority_score: int = Field(ge=0, le=100)
    plantation_suitability_score: int = Field(ge=0, le=100)
    overall_assessment: str
    recommended_interventions: list[RecommendedIntervention]
    missing_information: list[str]
    next_actions: list[str]
    measured_inputs: dict[str, Any]
    ai_generated: bool
    fallback_used: bool
    fallback_message: str | None = None
    model_used: str
    generated_at: str


def _clamp(val: float, lo: float, hi: float) -> float:
    return max(lo, min(hi, val))


def _gis_cache_path(cache_key: str, period: str) -> Path:
    safe_key = cache_key.replace("/", "_").replace(":", "_")
    safe_per = period.lower().replace("/", "_")
    return LOCAL_CACHE_DIR / f"{safe_key}_{safe_per}_cooling_gis_v1.json"


def _compute_extra_gee_indices(focus: Focus, period: str) -> dict[str, Any]:
    """Retrieve Sentinel-2 NDMI, NDWI, BSI and WorldCover land-cover + Open Buildings metrics from GEE."""
    mem_key = f"{focus.cache_key}:{period.lower()}"
    if mem_key in _GIS_MEM_CACHE:
        return {**_GIS_MEM_CACHE[mem_key], "cached": True}

    path = _gis_cache_path(focus.cache_key, period)
    if path.exists():
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
            _GIS_MEM_CACHE[mem_key] = data
            return {**data, "cached": True}
        except Exception:
            pass

    start, end = resolve_period_dates(period, lat=focus.lat, lng=focus.lng)
    init_ee()
    disk_poly = circle_polygon(focus.lat, focus.lng, focus.radius_km)
    disk_ee = ee.Geometry.Polygon(list(disk_poly.exterior.coords))

    def _s2_moisture_soil_indices() -> dict[str, Any]:
        s2 = (
            ee.ImageCollection("COPERNICUS/S2_SR_HARMONIZED")
            .filterBounds(disk_ee)
            .filterDate(start, end)
            .filter(ee.Filter.lt("CLOUDY_PIXEL_PERCENTAGE", 75))
            .select(["B2", "B3", "B4", "B8", "B11", "SCL"])
        )

        def _mask_and_indices(image: ee.Image) -> ee.Image:
            scl = image.select("SCL")
            clear = (
                scl.neq(0)
                .And(scl.neq(1))
                .And(scl.neq(3))
                .And(scl.neq(8))
                .And(scl.neq(9))
                .And(scl.neq(10))
                .And(scl.neq(11))
            )
            ndmi = image.normalizedDifference(["B8", "B11"]).rename("NDMI")
            ndwi = image.normalizedDifference(["B3", "B8"]).rename("NDWI")
            b2 = image.select("B2").toFloat()
            b4 = image.select("B4").toFloat()
            b8 = image.select("B8").toFloat()
            b11 = image.select("B11").toFloat()
            bsi = (
                b11.add(b4).subtract(b8.add(b2))
                .divide(b11.add(b4).add(b8).add(b2))
                .rename("BSI")
            )
            return ee.Image.cat([ndmi, ndwi, bsi]).updateMask(clear)

        comp = s2.map(_mask_and_indices).median()
        wc = ee.ImageCollection("ESA/WorldCover/v200").first().select("Map")
        wc_built = wc.eq(50).rename("WC_BUILT")
        wc_tree = wc.eq(10).rename("WC_TREE")
        wc_grass_bare = wc.eq(30).Or(wc.eq(60)).rename("WC_OPEN")
        wc_wet = wc.eq(90).Or(wc.eq(95)).rename("WC_WET")

        combined = ee.Image.cat([comp, wc_built, wc_tree, wc_grass_bare, wc_wet])
        return with_retry(
            lambda: combined.reduceRegion(
                ee.Reducer.mean(),
                disk_ee,
                scale=30,
                tileScale=4,
                maxPixels=1e7,
            ).getInfo()
        ) or {}

    def _building_sample() -> int | None:
        try:
            fc = ee.FeatureCollection("GOOGLE/Research/open-buildings/v3/polygons").filterBounds(disk_ee).limit(500)
            return int(with_retry(lambda: fc.size().getInfo()) or 0)
        except Exception:
            return None

    with ThreadPoolExecutor(max_workers=2) as pool:
        f_idx = pool.submit(_s2_moisture_soil_indices)
        f_bldg = pool.submit(_building_sample)
        idx_raw = f_idx.result()
        bldg_sample_count = f_bldg.result()

    out = {
        "ndmi_mean": round(float(idx_raw["NDMI"]), 3) if idx_raw.get("NDMI") is not None else None,
        "ndwi_mean": round(float(idx_raw["NDWI"]), 3) if idx_raw.get("NDWI") is not None else None,
        "bsi_mean": round(float(idx_raw["BSI"]), 3) if idx_raw.get("BSI") is not None else None,
        "built_up_pct": round(float(idx_raw["WC_BUILT"]) * 100.0, 1) if idx_raw.get("WC_BUILT") is not None else None,
        "worldcover_tree_pct": round(float(idx_raw["WC_TREE"]) * 100.0, 1) if idx_raw.get("WC_TREE") is not None else None,
        "grass_bare_pct": round(float(idx_raw["WC_OPEN"]) * 100.0, 1) if idx_raw.get("WC_OPEN") is not None else None,
        "wetland_pct": round(float(idx_raw["WC_WET"]) * 100.0, 1) if idx_raw.get("WC_WET") is not None else None,
        "open_buildings_sample_count": bldg_sample_count,
        "open_buildings_capped": bldg_sample_count is not None and bldg_sample_count >= 500,
        "gee_indices_available": idx_raw.get("NDMI") is not None or idx_raw.get("BSI") is not None,
    }
    _GIS_MEM_CACHE[mem_key] = out
    try:
        LOCAL_CACHE_DIR.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps(out), encoding="utf-8")
    except Exception as exc:
        logger.debug("Failed to cache supplementary cooling GIS metrics: %s", exc)
    return {**out, "cached": False}


def _collect_overpass_infrastructure(lat: float, lng: float, radius_km: float) -> dict[str, Any]:
    """Summarize road & civic infrastructure from Overpass (cache-first, non-blocking fallback)."""
    ck = place_cache_key(lat, lng, radius_km, "en")
    data = load_place_cache(ck, allow_stale=True)
    if data is None:
        try:
            data = _fetch_overpass_data(lat, lng, radius_km, "en")
            if data.get("success"):
                save_place_cache(ck, data)
        except Exception as exc:
            logger.debug("Overpass infra lookup failed: %s", exc)
            data = None

    if not data or not data.get("success"):
        return {
            "available": False,
            "road_segments_count": None,
            "arterial_roads": [],
            "civic_amenities_count": None,
            "parks_mapped_count": None,
            "note": "Overpass road and civic infrastructure telemetry unavailable right now.",
        }

    roads = data.get("roads") or []
    landmarks = data.get("landmarks") or []
    road_count = len(roads)
    arterial_names: list[str] = []
    seen_roads: set[str] = set()
    for r in roads:
        r_name = (r.get("name") or "").strip()
        hw = str((r.get("tags") or {}).get("highway") or "")
        if r_name and r_name not in seen_roads and hw in ("primary", "secondary", "tertiary", "trunk"):
            seen_roads.add(r_name)
            arterial_names.append(r_name)
            if len(arterial_names) >= 6:
                break
    if not arterial_names:
        for r in roads:
            r_name = (r.get("name") or "").strip()
            if r_name and r_name not in seen_roads:
                seen_roads.add(r_name)
                arterial_names.append(r_name)
                if len(arterial_names) >= 5:
                    break

    parks_count = sum(1 for lm in landmarks if (lm.get("tags") or {}).get("leisure") == "park")
    civic_count = sum(
        1
        for lm in landmarks
        if (lm.get("tags") or {}).get("amenity") in ("school", "hospital", "market", "place_of_worship")
        or (lm.get("tags") or {}).get("railway") == "station"
    )

    return {
        "available": True,
        "road_segments_count": road_count,
        "arterial_roads": arterial_names,
        "civic_amenities_count": civic_count,
        "parks_mapped_count": parks_count,
        "note": "Derived from OpenStreetMap Overpass highway, station, school, hospital, and park features.",
    }


def _compute_backend_scores(
    stats: dict[str, Any],
    gis: dict[str, Any],
    infra: dict[str, Any],
    zone: dict[str, Any] | None,
    focus: Focus,
) -> tuple[int, int, list[str], list[str], dict[str, Any]]:
    """Deterministically compute Urban Cooling Priority Score (0-100), Plantation Suitability Score (0-100),
    constraints, missing/unverified fields, and per-intervention evidence flags."""
    water_dominated = bool(stats.get("water_dominated"))
    area_ha = round(math.pi * (focus.radius_km ** 2) * 100.0, 1)

    lst_mean = zone.get("lst_celsius") if zone and zone.get("lst_celsius") is not None else stats.get("lst_mean")
    ndvi_mean = zone.get("mean_ndvi") if zone and zone.get("mean_ndvi") is not None else stats.get("ndvi_mean")
    plantable_ha = (
        float(zone.get("plantable_ha"))
        if zone and zone.get("plantable_ha") is not None
        else float(stats.get("plantable_ha_total") or 0.0)
    )
    target_area_ha = float(zone.get("area_ha") or 10.5) if zone else area_ha
    open_share_pct = round(_clamp((plantable_ha / max(0.1, target_area_ha)) * 100.0, 0.0, 100.0), 1)

    built_up_pct = gis.get("built_up_pct")
    grass_bare_pct = gis.get("grass_bare_pct")
    ndmi_mean = gis.get("ndmi_mean")
    ndwi_mean = gis.get("ndwi_mean")
    bsi_mean = gis.get("bsi_mean")
    hotspot_share = stats.get("hotspot_share")
    vs_surr = stats.get("vs_surroundings") or {}
    lst_delta = vs_surr.get("lst_delta")

    # 1. Urban Cooling Priority Score (0-100)
    if water_dominated:
        cooling_priority_score = 0
    elif zone and zone.get("priority_score") is not None:
        cooling_priority_score = int(round(_clamp(float(zone["priority_score"]), 0.0, 100.0)))
    else:
        heat_component = (
            _clamp((float(lst_mean) - 28.0) / 17.0, 0.0, 1.0)
            if lst_mean is not None
            else 0.5
        )
        if lst_delta is not None and float(lst_delta) > 0:
            heat_component = _clamp(heat_component + min(0.15, float(lst_delta) * 0.03), 0.0, 1.0)
        ndvi_deficit = (
            1.0 - _clamp((float(ndvi_mean) - 0.05) / 0.45, 0.0, 1.0)
            if ndvi_mean is not None
            else 0.5
        )
        exposure_component = (
            _clamp(float(built_up_pct) / 75.0, 0.0, 1.0)
            if built_up_pct is not None
            else _clamp(float(hotspot_share or 0.25) * 1.5, 0.0, 1.0)
        )
        cooling_priority_score = int(
            round(_clamp(100.0 * (0.45 * heat_component + 0.35 * ndvi_deficit + 0.20 * exposure_component), 0.0, 100.0))
        )

    # 2. Plantation Suitability / Sustainability Score (0-100)
    if water_dominated:
        plantation_suitability_score = 0
    else:
        pct_space = _clamp(open_share_pct / 20.0, 0.0, 1.0)
        # Absolute plantable land benchmark: 1.5 ha for a single H3 zone, 40 ha for a full focus circle
        ha_benchmark = 1.5 if zone else 40.0
        abs_space = _clamp(plantable_ha / ha_benchmark, 0.0, 1.0)
        space_score = max(pct_space, abs_space * 0.85)

        wc_open_factor = (
            _clamp(float(grass_bare_pct) / 40.0, 0.0, 1.0)
            if grass_bare_pct is not None
            else space_score
        )
        moisture_factor = (
            1.0
            if (ndmi_mean is not None and float(ndmi_mean) >= 0.0)
            else (0.65 if (ndmi_mean is not None and float(ndmi_mean) >= -0.10) else 0.40)
        )
        ground_score = 0.65 * wc_open_factor + 0.35 * moisture_factor

        unbuilt_score = (
            1.0 - _clamp((float(built_up_pct) - 15.0) / 75.0, 0.0, 1.0)
            if built_up_pct is not None
            else (0.7 if stats.get("building_footprints_available") else 0.55)
        )
        raw_suit = (0.50 * space_score + 0.30 * ground_score + 0.20 * unbuilt_score) * 100.0
        plantation_suitability_score = int(round(_clamp(raw_suit, 0.0, 100.0)))

    # 3. Constraints
    constraints: list[str] = []
    if water_dominated:
        constraints.append("Area is water-dominated (>80% water cover); terrestrial planting metrics are not applicable.")
    if open_share_pct < 10.0:
        constraints.append(
            f"Limited unbuilt ground-level plantable space ({plantable_ha:.2f} ha; {open_share_pct:.1f}% of analysed area)."
        )
    if built_up_pct is not None and float(built_up_pct) >= 45.0:
        constraints.append(f"High built-up density ({built_up_pct:.1f}% ESA WorldCover Built-up class) restricts large canopy plots.")
    if lst_mean is not None and float(lst_mean) >= 38.0:
        constraints.append(f"Severe daytime surface thermal load ({float(lst_mean):.1f} °C satellite overpass LST).")
    if ndmi_mean is not None and float(ndmi_mean) < 0.0:
        constraints.append(f"Low surface/vegetation moisture indicator (Sentinel-2 NDMI {ndmi_mean:.3f} < 0) signals dry stress risk for saplings.")
    if bsi_mean is not None and float(bsi_mean) > 0.05:
        constraints.append(f"Elevated Bare Soil Index (BSI {bsi_mean:.3f}) indicates heat-retaining bare soil or unshaded impervious surfaces.")
    if not stats.get("building_footprints_available"):
        constraints.append("Google Open Buildings v3 vector footprints unavailable here; built-up masking relies on 10 m ESA WorldCover.")

    # 4. Missing or unverified parameters (strict honesty)
    missing: list[str] = [
        "In-situ soil properties (depth, compaction, pH, drainage permeability)",
        "Building rooftop & facade structural load-bearing capacity",
        "Sub-surface utility corridors & municipal stormwater drainage capacity",
        "Local municipal water/irrigation supply capacity & treated greywater access",
        "Local municipal/contractor unit cost schedule (no local cost data available)",
    ]
    if lst_mean is None:
        missing.append("Landsat 8/9 Land Surface Temperature (insufficient cloud-free thermal scenes)")
    if ndvi_mean is None:
        missing.append("Sentinel-2 NDVI vegetation composite (insufficient cloud-free imagery)")
    if ndmi_mean is None or ndwi_mean is None or bsi_mean is None:
        missing.append("Sentinel-2 spectral moisture/soil indices (NDMI/NDWI/BSI unavailable)")
    if not stats.get("building_footprints_available"):
        missing.append("Vector building footprint geometry (Google Open Buildings coverage unavailable)")
    if not infra.get("available"):
        missing.append("Road & civic corridor geometry (Overpass OSM data unavailable)")

    # 5. Intervention Evidence Matrix
    high_heat = lst_mean is not None and float(lst_mean) >= 35.0
    low_veg = ndvi_mean is not None and float(ndvi_mean) < 0.30
    dense_built = (built_up_pct is not None and float(built_up_pct) >= 35.0) or bool(stats.get("building_footprints_available"))
    limited_ground = plantation_suitability_score < 45 or open_share_pct < 12.0

    evidence = {
        "ground_level_plantation": {
            "applicable": (not water_dominated) and plantable_ha >= 0.10,
            "strength": "high" if plantation_suitability_score >= 55 else ("moderate" if plantable_ha >= 0.10 else "low"),
            "basis": f"{plantable_ha:.2f} ha unbuilt open land ({open_share_pct:.1f}% of area) verified outside buildings/water.",
        },
        "rooftop_gardens": {
            "applicable": (not water_dominated) and dense_built and (high_heat or limited_ground),
            "strength": "high" if (dense_built and limited_ground) else "moderate",
            "basis": f"Built-up share {built_up_pct if built_up_pct is not None else 'present'}% and ground suitability {plantation_suitability_score}/100; structural & waterproofing check required.",
        },
        "cool_roofs": {
            "applicable": (not water_dominated) and high_heat and dense_built,
            "strength": "high" if (high_heat and dense_built) else "moderate",
            "basis": f"Elevated overpass surface heat ({lst_mean} °C LST) over built-up rooftops; high albedo coatings do not need irrigation.",
        },
        "green_walls": {
            "applicable": (not water_dominated) and dense_built and (low_veg or limited_ground),
            "strength": "moderate",
            "basis": f"High facade/building density with low vegetation (NDVI {ndvi_mean}); requires facade orientation, irrigation & structural audit.",
        },
        "urban_shade_corridors": {
            "applicable": (not water_dominated) and high_heat,
            "strength": "high" if high_heat else "moderate",
            "basis": "Targets high daytime pedestrian heat exposure along roads, transit nodes, schools, and clinics.",
        },
        "pocket_parks": {
            "applicable": (not water_dominated) and plantable_ha >= 0.10 and dense_built,
            "strength": "moderate" if plantable_ha >= 0.10 else "low",
            "basis": "Small fragmented open/bare parcels can serve as high-leverage micro-cooling civic pocket parks.",
        },
        "permeable_pavements": {
            "applicable": (not water_dominated) and (dense_built or (bsi_mean is not None and bsi_mean > 0.0)),
            "strength": "moderate",
            "basis": "Applicable for parking bays, plazas, and low-speed lanes pending soil permeability & utility clearance.",
        },
        "rain_gardens": {
            "applicable": (not water_dominated) and (ndmi_mean is None or float(ndmi_mean) < 0.05),
            "strength": "moderate",
            "basis": "Captures stormwater runoff to support street/park moisture; drainage & sub-surface soil infiltration audit required.",
        },
        "urban_green_belts": {
            "applicable": (not water_dominated) and plantable_ha >= 1.0,
            "strength": "moderate" if plantable_ha >= 2.0 else "low",
            "basis": f"{plantable_ha:.2f} ha aggregate open land may support connected edge/corridor green belts where parcels adjoin.",
        },
    }

    return cooling_priority_score, plantation_suitability_score, constraints, missing, evidence


def _build_deterministic_fallback(
    location_label: str,
    scope: Literal["neighborhood", "priority_zone"],
    cooling_score: int,
    suitability_score: int,
    measured_inputs: dict[str, Any],
    missing: list[str],
    fallback_message: str,
) -> CoolingRecommendationResponse:
    """Grounded, deterministic multi-intervention plan when Groq LLM is unconfigured or unavailable."""
    lst_mean = measured_inputs["lst"]["mean_c"]
    ndvi_mean = measured_inputs["ndvi"]["mean"]
    ndmi_mean = measured_inputs["ndmi"]["mean"]
    bsi_mean = measured_inputs["bsi"]["mean"]
    built_pct = measured_inputs["land_cover"]["built_up_pct"]
    plantable_ha = measured_inputs["open_spaces"]["plantable_ha"]
    trees_needed = measured_inputs["open_spaces"]["estimated_trees_capacity"]
    roads_avail = measured_inputs["roads_and_infrastructure"]["available"]
    road_count = measured_inputs["roads_and_infrastructure"]["road_segments_count"]
    dry_climate = ndmi_mean is not None and float(ndmi_mean) < 0.0
    low_suitability = suitability_score < 45
    high_built = built_pct is not None and float(built_pct) >= 35.0
    high_heat = lst_mean is not None and float(lst_mean) >= 34.0

    recs: list[RecommendedIntervention] = []

    if plantable_ha is not None and float(plantable_ha) >= 0.10:
        recs.append(
            RecommendedIntervention(
                name="Ground-Level Tree Plantation",
                category="Ground Plantation",
                priority="High" if suitability_score >= 45 else "Medium",
                feasibility=(
                    "Feasible pending soil, utility & land-tenure verification"
                    if suitability_score >= 45
                    else "Constrained — limited unbuilt ground area; combine with built-surface cooling"
                ),
                reason=(
                    f"{plantable_ha:.2f} ha of unbuilt open/sparse land (NDVI {ndvi_mean}, "
                    f"Plantation Suitability {suitability_score}/100) supports ~{int(trees_needed or 0):,} shade trees "
                    "at 20 m² mature crown spacing."
                ),
                problem_addressed=(
                    f"Elevated surface heat ({lst_mean} °C LST) and canopy deficit across exposed bare/sparse ground."
                    if lst_mean is not None
                    else "Low daytime shade canopy and vegetation deficit across open land."
                ),
                requirements=[
                    "Site soil & underground utility clearance audit",
                    "Drought-tolerant native sapling stock",
                    "Tree guards & 24–36 month early establishment watering plan",
                ],
                water_requirements=(
                    "High during first 2–3 dry seasons (NDMI indicates dry surface conditions); drip/tanker schedule required."
                    if dry_climate
                    else "Moderate supplemental irrigation during initial 24 months until root establishment."
                ),
                estimated_cost=None,
                maintenance="Seasonal pruning, mulching, survival audits, and drip/tanker irrigation for years 1–3.",
                expected_benefits="Direct pedestrian and ground-surface shading as canopy matures toward target NDVI 0.40.",
                evidence_limitations=(
                    "Exact cooling magnitude depends on tree survival and local R²; soil depth and underground utilities are unverified."
                ),
                validation_required=True,
                field_verification=[
                    "Verify municipal ownership/NOC and underground utility setbacks",
                    "Test soil compaction, depth, and water access on-site",
                ],
            )
        )

    if high_built or high_heat:
        recs.append(
            RecommendedIntervention(
                name="Cool Roofs / Reflective Roof Coatings",
                category="Building Envelope",
                priority="High" if (high_heat and (low_suitability or high_built)) else "Medium",
                feasibility="High near-term feasibility pending roof material inspection",
                reason=(
                    f"With {built_pct if built_pct is not None else 'dense'}% built-up cover and "
                    f"{lst_mean if lst_mean is not None else 'elevated'} °C surface temperature, "
                    "high-albedo roof coatings cool dense concrete/metal rooftops immediately without consuming ground space or irrigation water."
                ),
                problem_addressed="Extreme solar heat absorption on unshaded concrete, tin, and asbestos/dark rooftops.",
                requirements=[
                    "High-SRI elastomeric or lime-based reflective roof coating",
                    "Roof surface cleaning and minor crack waterproofing",
                    "Building owner/society consent",
                ],
                water_requirements="Minimal (no ongoing irrigation required; water needed only for periodic surface washing).",
                estimated_cost=None,
                maintenance="Annual pre-summer roof washing and coating touch-up every 3–5 years.",
                expected_benefits="Lowers roof surface skin temperature and indoor top-floor thermal gain without competing for scarce soil.",
                evidence_limitations="Roof material type, slope, and shading by adjacent taller buildings are not resolved from 10–30 m satellite pixels.",
                validation_required=True,
                field_verification=[
                    "Inspect existing roof substrate condition and waterproofing before coating",
                    "Prioritize unshaded public buildings, schools, clinics, and dense low-rise clusters",
                ],
            )
        )

    if low_suitability or high_built:
        recs.append(
            RecommendedIntervention(
                name="Rooftop Gardens",
                category="Building Envelope",
                priority="High" if (low_suitability and high_heat) else "Medium",
                feasibility="Requires structural validation",
                reason=(
                    f"Ground-level plantation suitability is constrained ({suitability_score}/100, {plantable_ha:.2f} ha open), "
                    f"while built-up cover reaches {built_pct if built_pct is not None else 'significant'}%."
                ),
                problem_addressed="High roof-level surface heat and lack of horizontal ground area for tree pits.",
                requirements=[
                    "Structural load-bearing assessment",
                    "Root-barrier waterproofing membrane & drainage mat",
                    "Lightweight growing medium & reliable water/greywater source",
                ],
                water_requirements=(
                    "Continuous drip irrigation needed; pair with rainwater harvesting or treated greywater due to low ambient moisture."
                    if dry_climate
                    else "Regular drip irrigation with drainage overflow protection."
                ),
                estimated_cost=None,
                maintenance="Ongoing irrigation check, drainage unclogging, weeding, and waterproofing inspection.",
                expected_benefits="Potential reduction in roof heat absorption, improved micro-climate, and localized stormwater retention.",
                evidence_limitations="Building structural capacity, parapet safety, and water pressure cannot be measured via satellite.",
                validation_required=True,
                field_verification=[
                    "Conduct certified structural engineer assessment of RCC slab load capacity",
                    "Confirm roof waterproofing integrity and reliable irrigation supply",
                ],
            )
        )

    if high_built and (ndvi_mean is None or float(ndvi_mean) < 0.25):
        recs.append(
            RecommendedIntervention(
                name="Green Walls / Vertical Gardens",
                category="Building Envelope",
                priority="Medium",
                feasibility="Requires facade structural & irrigation validation",
                reason=(
                    f"Dense built fabric ({built_pct if built_pct is not None else 'high'}% built-up) and low NDVI "
                    f"({ndvi_mean}) leave narrow street canyons where vertical facades receive intense solar load."
                ),
                problem_addressed="Heat storage and re-radiation from sun-exposed building walls and flyover/metro piers.",
                requirements=[
                    "Wall structural anchor & bracket framing",
                    "Automated drip fertigation line with drip tray",
                    "Hardy climbing/shrub species suited to wall solar orientation",
                ],
                water_requirements="Moderate-to-high automated drip irrigation (closed-loop collection recommended).",
                estimated_cost=None,
                maintenance="Bi-weekly drip emitter checks, nutrient dosing, pruning, and pump upkeep.",
                expected_benefits="Shades vertical masonry surfaces and lowers wall-surface temperatures along narrow streets.",
                evidence_limitations="Facade aspect, structural wall soundness, and long-term maintenance funding are unverified.",
                validation_required=True,
                field_verification=[
                    "Audit sun-facing south/west facades and wall load capacity",
                    "Confirm dedicated maintenance sponsor before installation",
                ],
            )
        )

    recs.append(
        RecommendedIntervention(
            name="Urban Shade Corridors",
            category="Corridor & Paving",
            priority="High" if high_heat else "Medium",
            feasibility=(
                "High feasibility along mapped arterial & transit corridors pending right-of-way audit"
                if roads_avail
                else "Requires street right-of-way & pedestrian footfall audit"
            ),
            reason=(
                f"{'Mapped ' + str(road_count or 0) + ' road segments and ' if roads_avail else ''}high daytime heat "
                f"({lst_mean} °C LST) create severe pedestrian thermal exposure along walking and transit routes."
            ),
            problem_addressed="Direct daytime solar exposure for commuters, students, and street vendors along unshaded streets.",
            requirements=[
                "Street right-of-way (ROW) width & utility clearance",
                "Continuous avenue trees where footpath soil exists, or architectural shade pergolas/awnings where utilities block pits",
                "High-SRI light pavement markings along crossings",
            ],
            water_requirements="Low where tensile/pergola shade is used; moderate if paired with linear street trees.",
            estimated_cost=None,
            maintenance="Periodic structural tension/cleaning checks for shade structures and tree-pit grate maintenance.",
            expected_benefits="Immediate reduction in mean radiant temperature for pedestrians along key transit/school corridors.",
            evidence_limitations="Exact footpath width, overhead cables, and underground pipes require ground survey.",
            validation_required=True,
            field_verification=[
                "Map pedestrian choke points near transit stops, schools, and clinics",
                "Verify footpath width (>= 2.0 m clear) and underground cable clearance",
            ],
        )
    )

    if plantable_ha is not None and 0.10 <= float(plantable_ha) < 15.0:
        recs.append(
            RecommendedIntervention(
                name="Pocket Parks",
                category="Ground Plantation",
                priority="Medium",
                feasibility="Requires municipal parcel ownership & access verification",
                reason=(
                    f"Fragmented unbuilt land ({plantable_ha:.2f} ha open; BSI {bsi_mean if bsi_mean is not None else 'unmeasured'}) "
                    "can be converted into neighborhood micro-parks where large park footprints do not fit."
                ),
                problem_addressed="Localized heat islands and lack of accessible shaded neighborhood respite.",
                requirements=[
                    "Municipal/public vacant plot identification",
                    "Permeable gravel/paver walkways, native shade trees, and seating",
                    "Solar lighting & community stewardship group",
                ],
                water_requirements="Moderate — drought-hardy natives paired with micro-rainwater swales.",
                estimated_cost=None,
                maintenance="Community/ward cleaning, seasonal pruning, and irrigation upkeep.",
                expected_benefits="Creates localized cool-island respite and increases neighborhood canopy accessibility.",
                evidence_limitations="Parcel legal boundaries and encumbrances are not identifiable from satellite land-cover pixels.",
                validation_required=True,
                field_verification=[
                    "Confirm public land title and absence of planned construction",
                    "Engage local ward office and neighborhood NGOs for stewardship",
                ],
            )
        )

    recs.append(
        RecommendedIntervention(
            name="Permeable Pavements & Rain Gardens",
            category="Blue-Green Drainage",
            priority="Medium" if (bsi_mean is not None and float(bsi_mean) > 0.0) else "Low",
            feasibility="Requires soil permeability & stormwater drainage verification",
            reason=(
                f"Bare soil / impervious signal (BSI {bsi_mean if bsi_mean is not None else 'present'}) and "
                f"surface moisture (NDMI {ndmi_mean if ndmi_mean is not None else 'unmeasured'}) indicate potential to replace "
                "heat-trapping asphalt bays and capture runoff in vegetated bioswales."
            ),
            problem_addressed="Heat retention from sealed paving and flash stormwater runoff bypassing dry urban soils.",
            requirements=[
                "Soil percolation & water-table depth test",
                "Permeable interlocking pavers / porous aggregate sub-base",
                "Sunken vegetated bio-retention basins along road edges",
            ],
            water_requirements="Self-sustaining via captured stormwater during monsoon; minimal dry-season flushing.",
            estimated_cost=None,
            maintenance="Bi-annual vacuum sweeping of permeable joints and sediment removal from rain-garden inlets.",
            expected_benefits="Lowers surface heat storage on parking/plaza surfaces while recharging root-zone moisture for nearby trees.",
            evidence_limitations="Sub-soil infiltration rate, groundwater table height, and heavy-axle traffic loads require geotechnical testing.",
            validation_required=True,
            field_verification=[
                "Run soil infiltration / percolation tests before excavating bioswales",
                "Confirm traffic-load rating for any carriageway or parking bay conversion",
            ],
        )
    )

    if plantable_ha is not None and float(plantable_ha) >= 2.0:
        recs.append(
            RecommendedIntervention(
                name="Urban Green Belts",
                category="Ground Plantation",
                priority="Medium",
                feasibility="Requires corridor land assembly & buffer clearance",
                reason=f"{plantable_ha:.2f} ha of aggregate open land may support connected multi-row buffers along arterial edges or drains.",
                problem_addressed="Perimeter heat advection, dust/PM2.5 dispersion, and fragmented canopy connectivity.",
                requirements=[
                    "Contiguous corridor buffer strips (road/rail/drain margins)",
                    "Multi-tier native tree + shrub windbreak/shade planting",
                ],
                water_requirements="Moderate in establishment years 1–3; lower long-term demand with native drought-hardy species.",
                estimated_cost=None,
                maintenance="Perimeter fencing/guarding, invasive weed removal, and annual pruning.",
                expected_benefits="Builds continuous micro-climate cooling corridors and filters particulate pollution.",
                evidence_limitations="Contiguity of individual open pixels across private/public boundaries needs CAD/GIS parcel check.",
                validation_required=True,
                field_verification=["Verify corridor right-of-way jurisdiction (municipal/rail/highway)"],
            )
        )

    recs = recs[:6]
    assessment = (
        f"Cooling Priority {cooling_score}/100 with "
        + (
            f"limited ground-level plantation suitability ({suitability_score}/100, {plantable_ha:.2f} ha open): "
            "prioritize Cool Roofs, Urban Shade Corridors, and structurally validated Rooftop Gardens alongside targeted planting."
            if low_suitability
            else f"viable ground plantation suitability ({suitability_score}/100, {plantable_ha:.2f} ha open): "
            "combine Ground-Level Tree Plantation & Pocket Parks with Cool Roofs and Shade Corridors for rapid heat relief."
        )
    )

    next_actions = [
        "Verify land ownership, underground utilities, and soil depth across the highest-priority open parcels.",
        "Audit municipal/public rooftops (schools, clinics, civic buildings) for Cool Roofs and structural Rooftop Garden capacity.",
        "Map pedestrian heat bottlenecks along major corridors for Urban Shade Corridors and water-sensitive drainage upgrades.",
    ]

    return CoolingRecommendationResponse(
        location=location_label,
        scope=scope,
        cooling_priority_score=cooling_score,
        plantation_suitability_score=suitability_score,
        overall_assessment=assessment,
        recommended_interventions=recs,
        missing_information=missing,
        next_actions=next_actions,
        measured_inputs=measured_inputs,
        ai_generated=False,
        fallback_used=True,
        fallback_message=fallback_message,
        model_used="rule-based-fallback",
        generated_at=datetime.now(timezone.utc).isoformat(),
    )


def generate_cooling_recommendations(
    focus: Focus,
    period: str = "summer",
    place_name: str | None = None,
    zone: dict[str, Any] | None = None,
    weather: dict[str, Any] | None = None,
) -> CoolingRecommendationResponse:
    """Gather backend GIS/satellite data, score suitability/priority, and ask Groq LLM for grounded alternative cooling strategies."""
    zone_id = str(zone.get("id")) if zone and zone.get("id") else ""
    scope: Literal["neighborhood", "priority_zone"] = "priority_zone" if zone_id else "neighborhood"
    location_label = (
        f"{zone.get('name') or zone_id} ({place_name})"
        if zone_id and place_name and str(zone.get("name") or "").lower() != place_name.lower()
        else str((zone.get("name") if zone else None) or place_name or f"{focus.lat:.4f}, {focus.lng:.4f}")
    )

    cache_key = f"{focus.cache_key}:{period.lower()}:{zone_id or 'area'}:{location_label}"
    if cache_key in _RECOMMENDATION_CACHE:
        return _RECOMMENDATION_CACHE[cache_key]

    units = build_units_geojson(focus, place_name)
    stats = get_local_stage2_stats(focus, period, units)

    # Fetch supplementary GEE indices (NDMI, NDWI, BSI, WorldCover built-up/open) & Overpass roads concurrently
    with ThreadPoolExecutor(max_workers=2) as pool:
        f_gis = pool.submit(_safe_compute_gis, focus, period)
        f_infra = pool.submit(_collect_overpass_infrastructure, focus.lat, focus.lng, focus.radius_km)
        gis = f_gis.result()
        infra = f_infra.result()

    cooling_score, suitability_score, constraints, missing, candidate_evidence = _compute_backend_scores(
        stats, gis, infra, zone, focus
    )

    bounds = list(circle_polygon(focus.lat, focus.lng, focus.radius_km).bounds)  # [minx, miny, maxx, maxy]
    plantable_ha = (
        round(float(zone["plantable_ha"]), 2)
        if zone and zone.get("plantable_ha") is not None
        else round(float(stats.get("plantable_ha_total") or 0.0), 2)
    )
    trees_cap = (
        int(zone["trees_needed"])
        if zone and zone.get("trees_needed") is not None
        else max(0, int(round((plantable_ha * 10000.0) / 20.0)))
    )
    vs_surr = stats.get("vs_surroundings") or {}

    measured_inputs: dict[str, Any] = {
        "location": {
            "name": location_label,
            "lat": round(focus.lat, 4),
            "lng": round(focus.lng, 4),
            "radius_km": focus.radius_km,
            "bbox_w_s_e_n": [round(x, 5) for x in bounds],
            "period": period,
            "scope": scope,
            "zone_id": zone_id or None,
        },
        "lst": {
            "mean_c": zone.get("lst_celsius") if zone and zone.get("lst_celsius") is not None else stats.get("lst_mean"),
            "min_c": stats.get("lst_min"),
            "p90_c": stats.get("lst_p90"),
            "max_c": stats.get("lst_max"),
            "delta_vs_surroundings_c": vs_surr.get("lst_delta"),
            "is_hotspot": bool(zone.get("hotspot")) if zone else None,
            "source": "Landsat 8/9 (~10:30 AM local overpass skin temperature)",
        },
        "ndvi": {
            "mean": zone.get("mean_ndvi") if zone and zone.get("mean_ndvi") is not None else stats.get("ndvi_mean"),
            "min": stats.get("ndvi_min"),
            "max": stats.get("ndvi_max"),
            "delta_vs_surroundings": vs_surr.get("ndvi_delta"),
            "source": "Copernicus Sentinel-2 SR",
        },
        "ndmi": {
            "mean": gis.get("ndmi_mean"),
            "interpretation": (
                "Dry/stressed canopy or impervious surface"
                if gis.get("ndmi_mean") is not None and float(gis["ndmi_mean"]) < 0.0
                else ("Moderate moisture" if gis.get("ndmi_mean") is not None else "Unavailable")
            ),
            "source": "Sentinel-2 (B8-B11)/(B8+B11)",
        },
        "ndwi": {
            "mean": gis.get("ndwi_mean"),
            "water_fraction": stats.get("water_fraction"),
            "water_dominated": bool(stats.get("water_dominated")),
            "source": "Sentinel-2 (B3-B8)/(B3+B8) & ESA WorldCover water class 80",
        },
        "bsi": {
            "mean": gis.get("bsi_mean"),
            "interpretation": (
                "High bare soil / exposed mineral surface"
                if gis.get("bsi_mean") is not None and float(gis["bsi_mean"]) > 0.05
                else ("Low-moderate bare soil signature" if gis.get("bsi_mean") is not None else "Unavailable")
            ),
            "source": "Sentinel-2 ((B11+B4)-(B8+B2))/((B11+B4)+(B8+B2))",
        },
        "land_cover": {
            "built_up_pct": gis.get("built_up_pct"),
            "tree_cover_pct": zone.get("tree_cover_pct") if zone and zone.get("tree_cover_pct") is not None else stats.get("tree_cover_pct"),
            "grass_bare_pct": gis.get("grass_bare_pct"),
            "wetland_pct": gis.get("wetland_pct"),
            "source": "ESA WorldCover v200",
        },
        "buildings": {
            "footprints_available": bool(stats.get("building_footprints_available")),
            "open_buildings_sample_count": gis.get("open_buildings_sample_count"),
            "open_buildings_capped": gis.get("open_buildings_capped"),
            "source": "Google Open Buildings v3 + ESA WorldCover built-up",
        },
        "roads_and_infrastructure": infra,
        "open_spaces": {
            "plantable_ha": plantable_ha,
            "estimated_trees_capacity": trees_cap,
            "population_exposed": zone.get("population") if zone else None,
            "expected_cooling_c": zone.get("expected_cooling_c") if zone else None,
        },
        "weather": {
            "air_temp_celsius": weather.get("air_temp_celsius") if weather else None,
            "humidity_pct": weather.get("humidity_pct") if weather else None,
            "source": "Open-Meteo (when fetched)" if weather else "Not fetched",
        },
        "scores": {
            "urban_cooling_priority_score": cooling_score,
            "plantation_suitability_score": suitability_score,
        },
        "soil_properties_status": "Estimated surface proxy only (Sentinel-2 BSI); in-situ depth, pH & compaction missing.",
        "water_availability_status": (
            f"Satellite NDMI={gis.get('ndmi_mean')}, NDWI={gis.get('ndwi_mean')}; municipal irrigation supply unverified."
        ),
        "cost_data_available": False,
        "constraints": constraints,
        "missing_or_unverified": missing,
        "candidate_evidence": candidate_evidence,
        "satellites": stats.get("satellites") or [],
        "data_confidence": {
            "ndvi": stats.get("confidence", "unavailable"),
            "lst": stats.get("lst_confidence", "unavailable"),
            "mask": stats.get("mask_confidence", "unavailable"),
        },
    }

    system_prompt = (
        f"{CHAAYA_DOMAIN_TRAINING}\n\n"
        "You are now acting as CHHAYA's Alternative Urban Cooling Recommendation Engine.\n"
        "CRITICAL ARCHITECTURAL RULES:\n"
        "1. NEVER recalculate, alter, or invent satellite indices, building locations, soil pH/depth, or suitability/priority scores. "
        "Copy 'location', 'cooling_priority_score', and 'plantation_suitability_score' EXACTLY from the provided backend 'scores' and 'location.name'.\n"
        "2. Evaluate BOTH ground-level plantation AND alternative interventions (Rooftop Gardens, Cool Roofs / Reflective Roof Coatings, "
        "Green Walls / Vertical Gardens, Urban Shade Corridors, Pocket Parks, Permeable Pavements, Rain Gardens, Urban Green Belts, or other "
        "evidence-backed urban cooling measures) whenever traditional plantation is unsuitable, limited, or insufficient.\n"
        "3. Rank 4 to 6 recommended interventions by feasibility, cooling priority, cost practicality, and maintenance burden.\n"
        "4. NEVER fabricate budgets or costs: since 'cost_data_available' is false in the input, you MUST set 'estimated_cost' to null on every item.\n"
        "5. NEVER invent cooling effect percentages (°C) unless directly backed by a non-null 'expected_cooling_c' from the input; explicitly state 'evidence_limitations' and 'field_verification'.\n"
        "6. Return ONLY valid JSON matching this exact schema:\n"
        "{\n"
        '  "location": "string (exact backend location.name)",\n'
        '  "cooling_priority_score": integer (exact backend score),\n'
        '  "plantation_suitability_score": integer (exact backend score),\n'
        '  "overall_assessment": "concise 1-2 sentence synthesis of priority vs ground-plantation vs alternative cooling needs",\n'
        '  "recommended_interventions": [\n'
        "    {\n"
        '      "name": "string",\n'
        '      "category": "Ground Plantation | Building Envelope | Corridor & Paving | Blue-Green Drainage",\n'
        '      "priority": "High | Medium | Low",\n'
        '      "feasibility": "string (e.g. Requires structural validation / Feasible pending utility check)",\n'
        '      "reason": "1-2 sentences grounded in exact input metrics",\n'
        '      "problem_addressed": "1 concise sentence",\n'
        '      "requirements": ["3-4 concrete infrastructure/resource items"],\n'
        '      "water_requirements": "1 sentence referencing NDMI/water constraints",\n'
        '      "estimated_cost": null,\n'
        '      "maintenance": "1 concise sentence",\n'
        '      "expected_benefits": "qualitative or strictly grounded expected effect",\n'
        '      "evidence_limitations": "what cannot be verified from satellite data alone",\n'
        '      "validation_required": true,\n'
        '      "field_verification": ["1-2 actionable on-site verification steps"]\n'
        "    }\n"
        "  ],\n"
        '  "missing_information": ["list missing/unverified local parameters"],\n'
        '  "next_actions": ["3-4 prioritized practical next steps for city planners / community"]\n'
        "}"
    )

    llm_payload = {
        "location": measured_inputs["location"],
        "lst": measured_inputs["lst"],
        "ndvi": measured_inputs["ndvi"],
        "ndmi": measured_inputs["ndmi"],
        "ndwi": measured_inputs["ndwi"],
        "bsi": measured_inputs["bsi"],
        "land_cover": measured_inputs["land_cover"],
        "buildings": measured_inputs["buildings"],
        "roads_and_infrastructure": measured_inputs["roads_and_infrastructure"],
        "open_spaces": measured_inputs["open_spaces"],
        "weather": measured_inputs["weather"],
        "scores": measured_inputs["scores"],
        "soil_properties_status": measured_inputs["soil_properties_status"],
        "water_availability_status": measured_inputs["water_availability_status"],
        "cost_data_available": False,
        "constraints": constraints,
        "missing_or_unverified": missing,
        "candidate_evidence": candidate_evidence,
    }

    raw, model_used = _call_groq_chat(
        [
            {"role": "system", "content": system_prompt},
            {"role": "user", "content": json.dumps(llm_payload)},
        ],
        max_tokens=2600,
        temperature=0.2,
        json_mode=True,
    )

    if raw:
        try:
            parsed = _LLMCoolingOutput.model_validate_json(_extract_json_object(raw))
            # Enforce backend authority over scores, location, missing items, and null cost guard
            cleaned_interventions: list[RecommendedIntervention] = []
            for item in parsed.recommended_interventions:
                cleaned_interventions.append(
                    RecommendedIntervention(
                        name=strip_links_and_html(item.name),
                        category=strip_links_and_html(item.category),
                        priority=item.priority,
                        feasibility=strip_links_and_html(item.feasibility),
                        reason=strip_links_and_html(item.reason),
                        problem_addressed=strip_links_and_html(item.problem_addressed),
                        requirements=[strip_links_and_html(r) for r in item.requirements if r.strip()],
                        water_requirements=strip_links_and_html(item.water_requirements),
                        estimated_cost=None,  # Cost data is not available locally; never allow fabricated figures
                        maintenance=strip_links_and_html(item.maintenance),
                        expected_benefits=strip_links_and_html(item.expected_benefits),
                        evidence_limitations=strip_links_and_html(item.evidence_limitations),
                        validation_required=bool(item.validation_required),
                        field_verification=[strip_links_and_html(v) for v in item.field_verification if v.strip()],
                    )
                )

            merged_missing = list(dict.fromkeys([*missing, *(strip_links_and_html(m) for m in parsed.missing_information if m.strip())]))
            result = CoolingRecommendationResponse(
                location=location_label,
                scope=scope,
                cooling_priority_score=cooling_score,
                plantation_suitability_score=suitability_score,
                overall_assessment=strip_links_and_html(parsed.overall_assessment),
                recommended_interventions=cleaned_interventions,
                missing_information=merged_missing,
                next_actions=[strip_links_and_html(a) for a in parsed.next_actions if a.strip()] or [
                    "Validate structural, utility, and soil conditions on-site before implementation."
                ],
                measured_inputs=measured_inputs,
                ai_generated=True,
                fallback_used=False,
                fallback_message=None,
                model_used=model_used,
                generated_at=datetime.now(timezone.utc).isoformat(),
            )
            _RECOMMENDATION_CACHE[cache_key] = result
            return result
        except Exception as exc:
            logger.warning("Groq cooling recommendation JSON validation failed (%s): %s", model_used, exc)
            fallback_reason = (
                "Groq AI response did not pass schema validation; showing deterministic backend cooling assessment."
            )
    else:
        fallback_reason = (
            "Groq LLM is unavailable or not configured (GROQ_API_KEY missing/rate-limited); "
            "showing deterministic backend cooling recommendations derived from satellite and GIS telemetry."
        )

    fallback = _build_deterministic_fallback(
        location_label=location_label,
        scope=scope,
        cooling_score=cooling_score,
        suitability_score=suitability_score,
        measured_inputs=measured_inputs,
        missing=missing,
        fallback_message=fallback_reason,
    )
    _RECOMMENDATION_CACHE[cache_key] = fallback
    return fallback


def _safe_compute_gis(focus: Focus, period: str) -> dict[str, Any]:
    try:
        return _compute_extra_gee_indices(focus, period)
    except Exception as exc:
        logger.warning("Supplementary GEE indices (NDMI/NDWI/BSI) unavailable for %s: %s", focus.cache_key, exc)
        return {
            "ndmi_mean": None,
            "ndwi_mean": None,
            "bsi_mean": None,
            "built_up_pct": None,
            "worldcover_tree_pct": None,
            "grass_bare_pct": None,
            "wetland_pct": None,
            "open_buildings_sample_count": None,
            "open_buildings_capped": False,
            "gee_indices_available": False,
            "cached": False,
        }
