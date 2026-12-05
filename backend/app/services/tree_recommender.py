"""Data-verified Native Tree Recommendation System backed by GBIF Occurrence API
and regional urban forestry ecological references (CPCB / BMC / MoEFCC).
"""

from __future__ import annotations

import json
import logging
from concurrent.futures import ThreadPoolExecutor
from typing import Any

import httpx
from cachetools import TTLCache
from pydantic import BaseModel, Field

from app.services.geo_focus import Focus
from app.services.h3_units import build_units_geojson
from app.services.local_metrics import LOCAL_CACHE_DIR, get_local_stage2_stats

logger = logging.getLogger(__name__)

_GBIF_MEM_CACHE: TTLCache = TTLCache(maxsize=512, ttl=7 * 86400)
_GBIF_CACHE_DIR = LOCAL_CACHE_DIR / "gbif_species_cache"


class TreeSpeciesCatalogItem(BaseModel):
    common_name: str
    scientific_name: str
    family: str
    regions: list[str]
    min_temp_c: float
    max_temp_c: float
    drought_tolerance: str  # High | Moderate-High | Moderate
    water_need: str
    mature_canopy_m2: int
    root_suitability: str  # street_safe | park_or_wide_median
    cooling_trait: str
    air_quality_trait: str
    reference_source: str
    sapling_pit_guard_inr: int = 350
    maintenance_3yr_inr: int = 600


# Ecologically vetted native urban forestry species (strictly excludes invasive exotics
# such as Prosopis juliflora or Eucalyptus camaldulensis).
VETTED_SPECIES_CATALOG: list[TreeSpeciesCatalogItem] = [
    TreeSpeciesCatalogItem(
        common_name="Neem",
        scientific_name="Azadirachta indica",
        family="Meliaceae",
        regions=["india_coastal", "india_semi_arid", "india_plains", "tropical_global"],
        min_temp_c=18.0,
        max_temp_c=49.0,
        drought_tolerance="High",
        water_need="Low once established (seasonal dry-month watering in years 1–2)",
        mature_canopy_m2=28,
        root_suitability="street_safe",
        cooling_trait="Dense evergreen-to-semi-evergreen crown lowers pavement skin heat and provides year-round shade.",
        air_quality_trait="High Air Pollution Tolerance Index (APTI); traps roadside PM2.5/PM10 dust.",
        reference_source="CPCB Urban Greening Guidelines & BMC Tree Authority Native List",
        sapling_pit_guard_inr=350,
        maintenance_3yr_inr=520,
    ),
    TreeSpeciesCatalogItem(
        common_name="Karanj / Indian Beech",
        scientific_name="Millettia pinnata",
        family="Fabaceae",
        regions=["india_coastal", "india_semi_arid", "india_plains", "tropical_global"],
        min_temp_c=16.0,
        max_temp_c=47.0,
        drought_tolerance="High",
        water_need="Low–Moderate (tolerates coastal humidity, salinity, and compacted urban soils)",
        mature_canopy_m2=24,
        root_suitability="street_safe",
        cooling_trait="Broad rounded crown suited for narrow road margins and heat-exposed parking/walkway edges.",
        air_quality_trait="Nitrogen-fixing legume that enriches degraded urban soils while buffering traffic heat.",
        reference_source="CPCB Urban Greening Guidelines & BMC Tree Authority Native List",
        sapling_pit_guard_inr=360,
        maintenance_3yr_inr=550,
    ),
    TreeSpeciesCatalogItem(
        common_name="Arjun",
        scientific_name="Terminalia arjuna",
        family="Combretaceae",
        regions=["india_coastal", "india_semi_arid", "india_plains"],
        min_temp_c=16.0,
        max_temp_c=46.0,
        drought_tolerance="Moderate-High",
        water_need="Moderate (performs well along drainage lines, monsoon-fed pockets, and humid zones)",
        mature_canopy_m2=35,
        root_suitability="park_or_wide_median",
        cooling_trait="Tall spreading canopy with strong evapotranspiration cooling for open civic grounds and avenues.",
        air_quality_trait="High dust interception and carbon sequestration in dense urban corridors.",
        reference_source="MoEFCC / CPCB Native Avenue & Riparian Tree List",
        sapling_pit_guard_inr=420,
        maintenance_3yr_inr=620,
    ),
    TreeSpeciesCatalogItem(
        common_name="Jamun / Malabar Plum",
        scientific_name="Syzygium cumini",
        family="Myrtaceae",
        regions=["india_coastal", "india_semi_arid", "india_plains"],
        min_temp_c=15.0,
        max_temp_c=45.0,
        drought_tolerance="Moderate-High",
        water_need="Moderate (thrives in tropical coastal and monsoon-recharged urban soils)",
        mature_canopy_m2=32,
        root_suitability="park_or_wide_median",
        cooling_trait="Thick glossy foliage creates cool microclimates and deep midday shade over parks and schoolyards.",
        air_quality_trait="Supports urban pollinators/birds while filtering particulate matter.",
        reference_source="BMC Tree Authority Native List & CPCB Greenbelt Guidelines",
        sapling_pit_guard_inr=400,
        maintenance_3yr_inr=640,
    ),
    TreeSpeciesCatalogItem(
        common_name="Bakul / Spanish Cherry",
        scientific_name="Mimusops elengi",
        family="Sapotaceae",
        regions=["india_coastal", "india_plains"],
        min_temp_c=18.0,
        max_temp_c=44.0,
        drought_tolerance="Moderate-High",
        water_need="Moderate (well-adapted to coastal humid cities and shaded courtyards)",
        mature_canopy_m2=22,
        root_suitability="street_safe",
        cooling_trait="Compact, dense evergreen dome ideal for pedestrian footpaths, clinics, and school perimeters.",
        air_quality_trait="Evergreen leaf cover provides continuous year-round particulate trapping.",
        reference_source="BMC Tree Authority Native Urban Avenue List",
        sapling_pit_guard_inr=380,
        maintenance_3yr_inr=620,
    ),
    TreeSpeciesCatalogItem(
        common_name="Peepal / Sacred Fig",
        scientific_name="Ficus religiosa",
        family="Moraceae",
        regions=["india_coastal", "india_semi_arid", "india_plains"],
        min_temp_c=14.0,
        max_temp_c=48.0,
        drought_tolerance="High",
        water_need="Low once established (reserve for open civic parks >= 0.5 ha away from underground pipes)",
        mature_canopy_m2=55,
        root_suitability="park_or_wide_median",
        cooling_trait="Massive umbrella canopy delivers high evapotranspiration cooling across large open plots.",
        air_quality_trait="Keystone native biodiversity tree with high stomatal conductance.",
        reference_source="CPCB Urban Forestry & MoEFCC Native Keystone Species",
        sapling_pit_guard_inr=450,
        maintenance_3yr_inr=540,
    ),
    TreeSpeciesCatalogItem(
        common_name="Kachnar / Orchid Tree",
        scientific_name="Bauhinia variegata",
        family="Fabaceae",
        regions=["india_coastal", "india_semi_arid", "india_plains", "tropical_global"],
        min_temp_c=14.0,
        max_temp_c=45.0,
        drought_tolerance="Moderate-High",
        water_need="Low–Moderate (suited to small urban tree pits and residential streets)",
        mature_canopy_m2=18,
        root_suitability="street_safe",
        cooling_trait="Non-aggressive root system fits tight urban sidewalks without uplifting pavement.",
        air_quality_trait="Tolerates urban exhaust and supports urban pollinators.",
        reference_source="CPCB Urban Greening Guidelines",
        sapling_pit_guard_inr=340,
        maintenance_3yr_inr=580,
    ),
    TreeSpeciesCatalogItem(
        common_name="Jarul / Pride of India",
        scientific_name="Lagerstroemia speciosa",
        family="Lythraceae",
        regions=["india_coastal", "india_plains", "tropical_global"],
        min_temp_c=18.0,
        max_temp_c=44.0,
        drought_tolerance="Moderate",
        water_need="Moderate (ideal for monsoon-belt streets, rain gardens, and coastal medians)",
        mature_canopy_m2=22,
        root_suitability="street_safe",
        cooling_trait="Medium spreading crown cools street canyons and rain-garden swales.",
        air_quality_trait="Well-suited to high-rainfall urban corridors and stormwater bio-swales.",
        reference_source="BMC Tree Authority Native List & CPCB Avenue Manual",
        sapling_pit_guard_inr=380,
        maintenance_3yr_inr=680,
    ),
    TreeSpeciesCatalogItem(
        common_name="Indian Almond",
        scientific_name="Terminalia catappa",
        family="Combretaceae",
        regions=["india_coastal", "tropical_global"],
        min_temp_c=20.0,
        max_temp_c=44.0,
        drought_tolerance="Moderate-High",
        water_need="Low–Moderate (salt- and wind-tolerant along coastal/estuarine belts)",
        mature_canopy_m2=30,
        root_suitability="park_or_wide_median",
        cooling_trait="Tiered horizontal branches act like natural parasols over hot coastal plazas and promenades.",
        air_quality_trait="Resilient against coastal winds and urban heat stress.",
        reference_source="MoEFCC Coastal Shelterbelt & BMC Native List",
        sapling_pit_guard_inr=400,
        maintenance_3yr_inr=580,
    ),
]


class TreeRecommendationItem(BaseModel):
    common_name: str
    scientific_name: str
    family: str
    suitability_score: int = Field(ge=0, le=100)
    planting_share_pct: int = Field(ge=1, le=100)
    estimated_saplings: int = Field(ge=0)
    why_required: str
    why_beneficial: str
    water_need: str
    drought_tolerance: str
    root_suitability: str
    mature_canopy_m2: int
    gbif_verified: bool
    gbif_taxon_key: int | None = None
    gbif_url: str | None = None
    local_occurrences_50km: int | None = None
    reference_source: str
    unit_planting_cost_inr: int
    unit_maintenance_3yr_inr: int
    unit_total_cost_inr: int
    estimated_planting_cost_inr: int
    estimated_maintenance_3yr_inr: int
    estimated_total_cost_inr: int


class TreeCostSummary(BaseModel):
    total_saplings: int
    total_planting_cost_inr: int
    total_maintenance_3yr_inr: int
    total_3yr_budget_inr: int
    avg_cost_per_tree_inr: int
    cost_basis: str


class TreeRecommendationResponse(BaseModel):
    location: str
    biogeographic_zone: str
    lst_c: float | None
    ndvi_mean: float | None
    plantable_ha: float
    total_trees_capacity: int
    gbif_api_status: str
    recommendations: list[TreeRecommendationItem]
    cost_summary: TreeCostSummary
    data_sources: list[str]


def _classify_biogeographic_zone(lat: float, lng: float) -> tuple[str, str]:
    if 6.4 <= lat <= 37.6 and 68.1 <= lng <= 97.4:
        # Western coastal & Konkan / Sahyadri humid-tropical belt
        if lng <= 75.5 and lat <= 21.5:
            return "india_coastal", "Tropical Coastal / Konkan & Western Belt"
        if lat <= 24.0:
            return "india_semi_arid", "Tropical Deccan / Central Belt"
        return "india_plains", "Subtropical Indo-Gangetic / Northern Belt"
    return "tropical_global", "Global Urban Tropical / Subtropical"


def _lookup_gbif_occurrence(scientific_name: str, lat: float, lng: float) -> dict[str, Any]:
    """Query GBIF Occurrence API within ~55 km bounding box (cached 7 days on disk/memory)."""
    lat_b = round(lat, 1)
    lng_b = round(lng, 1)
    ck = f"{scientific_name}:{lat_b}:{lng_b}"
    if ck in _GBIF_MEM_CACHE:
        return _GBIF_MEM_CACHE[ck]

    safe_sp = scientific_name.lower().replace(" ", "_")
    cpath = _GBIF_CACHE_DIR / f"{safe_sp}_{lat_b}_{lng_b}.json"
    if cpath.exists():
        try:
            data = json.loads(cpath.read_text(encoding="utf-8"))
            _GBIF_MEM_CACHE[ck] = data
            return data
        except Exception:
            pass

    out: dict[str, Any] = {"gbif_verified": False, "gbif_taxon_key": None, "local_occurrences_50km": None}
    try:
        with httpx.Client(timeout=5.0, trust_env=False) as client:
            resp = client.get(
                "https://api.gbif.org/v1/occurrence/search",
                params={
                    "scientificName": scientific_name,
                    "decimalLatitude": f"{lat - 0.5:.3f},{lat + 0.5:.3f}",
                    "decimalLongitude": f"{lng - 0.5:.3f},{lng + 0.5:.3f}",
                    "limit": 1,
                },
            )
            if resp.status_code == 200:
                payload = resp.json()
                count = int(payload.get("count") or 0)
                results = payload.get("results") or []
                taxon_key = results[0].get("speciesKey") or results[0].get("taxonKey") if results else None
                if taxon_key is None:
                    # Fallback match endpoint for canonical GBIF taxonKey even if 0 local records
                    m_resp = client.get(
                        "https://api.gbif.org/v1/species/match",
                        params={"name": scientific_name},
                    )
                    if m_resp.status_code == 200:
                        taxon_key = m_resp.json().get("usageKey")
                out = {
                    "gbif_verified": bool(taxon_key),
                    "gbif_taxon_key": int(taxon_key) if taxon_key else None,
                    "local_occurrences_50km": count,
                }
    except Exception as exc:
        logger.debug("GBIF lookup failed for %s: %s", scientific_name, type(exc).__name__)

    _GBIF_MEM_CACHE[ck] = out
    try:
        _GBIF_CACHE_DIR.mkdir(parents=True, exist_ok=True)
        cpath.write_text(json.dumps(out), encoding="utf-8")
    except Exception:
        pass
    return out


def generate_tree_recommendations(
    focus: Focus,
    period: str = "summer",
    place_name: str | None = None,
    zone: dict[str, Any] | None = None,
) -> TreeRecommendationResponse:
    """Recommend vetted native tree species grounded in satellite telemetry + GBIF API records."""
    units = build_units_geojson(focus, place_name)
    stats = get_local_stage2_stats(focus, period, units)

    region_code, region_label = _classify_biogeographic_zone(focus.lat, focus.lng)
    lst_c = zone.get("lst_celsius") if zone and zone.get("lst_celsius") is not None else stats.get("lst_mean")
    ndvi_mean = zone.get("mean_ndvi") if zone and zone.get("mean_ndvi") is not None else stats.get("ndvi_mean")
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
    location_label = str((zone.get("name") if zone else None) or place_name or f"{focus.lat:.4f}, {focus.lng:.4f}")

    candidates = [sp for sp in VETTED_SPECIES_CATALOG if region_code in sp.regions]
    if not candidates:
        candidates = list(VETTED_SPECIES_CATALOG)

    # Query GBIF API concurrently for all regional candidate species (cached 7 days)
    with ThreadPoolExecutor(max_workers=min(6, len(candidates))) as pool:
        gbif_futures = {
            sp.scientific_name: pool.submit(_lookup_gbif_occurrence, sp.scientific_name, focus.lat, focus.lng)
            for sp in candidates
        }
        gbif_results = {name: fut.result() for name, fut in gbif_futures.items()}

    high_heat = lst_c is not None and float(lst_c) >= 38.0
    compact_site = plantable_ha < 1.0
    scored: list[tuple[int, TreeSpeciesCatalogItem, dict[str, Any]]] = []

    for sp in candidates:
        gbif = gbif_results[sp.scientific_name]
        score = 72
        if high_heat and sp.drought_tolerance == "High":
            score += 14
        elif high_heat and sp.drought_tolerance == "Moderate-High":
            score += 8
        if compact_site and sp.root_suitability == "street_safe":
            score += 10
        elif not compact_site and sp.mature_canopy_m2 >= 30:
            score += 8
        if (gbif.get("local_occurrences_50km") or 0) > 0:
            score += 6
        if gbif.get("gbif_verified"):
            score += 3
        scored.append((min(99, score), sp, gbif))

    scored.sort(key=lambda x: x[0], reverse=True)
    top = scored[:4]

    total_score = sum(s for s, _, _ in top) or 1
    shares = [max(15, round((s / total_score) * 100)) for s, _, _ in top]
    # Normalize shares to sum to 100
    diff = 100 - sum(shares)
    shares[0] += diff

    any_gbif = any(g.get("gbif_verified") for _, _, g in top)
    lst_txt = f"{float(lst_c):.1f} °C daytime LST" if lst_c is not None else "elevated daytime surface heat"
    ndvi_txt = f"NDVI {float(ndvi_mean):.2f}" if ndvi_mean is not None else "low vegetation density"

    items: list[TreeRecommendationItem] = []
    for idx, (sc, sp, gbif) in enumerate(top):
        share = shares[idx]
        saplings = max(1, round(trees_cap * (share / 100.0))) if trees_cap > 0 else 0
        occ = gbif.get("local_occurrences_50km")
        occ_txt = f" ({occ} verified GBIF records within ~55 km)" if occ else ""
        root_txt = (
            "non-invasive street-safe roots suited to road edges and compact plots"
            if sp.root_suitability == "street_safe"
            else "deep broad root spread suited to open parks and wide civic buffers"
        )

        why_required = (
            f"{location_label} faces {lst_txt} with {ndvi_txt} across {plantable_ha:.2f} ha of unbuilt land; "
            f"{sp.common_name} brings {sp.drought_tolerance.lower()} drought resilience and {root_txt}{occ_txt}."
        )
        why_beneficial = f"{sp.cooling_trait} {sp.air_quality_trait}"

        t_key = gbif.get("gbif_taxon_key")
        u_plant = sp.sapling_pit_guard_inr
        u_maint = sp.maintenance_3yr_inr
        u_total = u_plant + u_maint
        est_plant = saplings * u_plant
        est_maint = saplings * u_maint
        est_total = est_plant + est_maint
        items.append(
            TreeRecommendationItem(
                common_name=sp.common_name,
                scientific_name=sp.scientific_name,
                family=sp.family,
                suitability_score=sc,
                planting_share_pct=share,
                estimated_saplings=saplings,
                why_required=why_required,
                why_beneficial=why_beneficial,
                water_need=sp.water_need,
                drought_tolerance=sp.drought_tolerance,
                root_suitability="Street / Compact Plot Safe" if sp.root_suitability == "street_safe" else "Open Park / Wide Buffer",
                mature_canopy_m2=sp.mature_canopy_m2,
                gbif_verified=bool(gbif.get("gbif_verified")),
                gbif_taxon_key=t_key,
                gbif_url=f"https://www.gbif.org/species/{t_key}" if t_key else None,
                local_occurrences_50km=occ,
                reference_source=sp.reference_source,
                unit_planting_cost_inr=u_plant,
                unit_maintenance_3yr_inr=u_maint,
                unit_total_cost_inr=u_total,
                estimated_planting_cost_inr=est_plant,
                estimated_maintenance_3yr_inr=est_maint,
                estimated_total_cost_inr=est_total,
            )
        )

    tot_saplings = sum(i.estimated_saplings for i in items)
    tot_plant = sum(i.estimated_planting_cost_inr for i in items)
    tot_maint = sum(i.estimated_maintenance_3yr_inr for i in items)
    tot_budget = tot_plant + tot_maint
    avg_per_tree = round(tot_budget / tot_saplings) if tot_saplings > 0 else 0

    return TreeRecommendationResponse(
        location=location_label,
        biogeographic_zone=region_label,
        lst_c=round(float(lst_c), 1) if lst_c is not None else None,
        ndvi_mean=round(float(ndvi_mean), 3) if ndvi_mean is not None else None,
        plantable_ha=plantable_ha,
        total_trees_capacity=trees_cap,
        gbif_api_status="verified_live" if any_gbif else "regional_reference_fallback",
        recommendations=items,
        cost_summary=TreeCostSummary(
            total_saplings=tot_saplings,
            total_planting_cost_inr=tot_plant,
            total_maintenance_3yr_inr=tot_maint,
            total_3yr_budget_inr=tot_budget,
            avg_cost_per_tree_inr=avg_per_tree,
            cost_basis=(
                "Indicative municipal benchmark (INR): ₹340–₹450/sapling (pit, sapling & tree-guard by species) "
                "+ ₹520–₹680/tree for 3-year watering & care by drought tolerance. Verify against local PWD/municipal SOR rates."
            ),
        ),
        data_sources=[
            "GBIF Occurrence & Species API (api.gbif.org/v1)",
            "CPCB Urban Greening Guidelines / BMC Tree Authority Native List",
            "Sentinel-2 NDVI, Landsat 8/9 LST & ESA WorldCover v200",
        ],
    )
