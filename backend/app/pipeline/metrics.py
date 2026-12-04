import math
from statistics import median, stdev
from typing import Sequence

from app.config import get_settings


def sentinel2_ndvi(b8: float, b4: float) -> float:
    """Compute NDVI from Sentinel-2 B8 (NIR) and B4 (Red) reflectance."""
    denom = b8 + b4
    if denom == 0:
        return 0.0
    return max(-1.0, min(1.0, (b8 - b4) / denom))


def landsat_lst_celsius(st_b10: float) -> float:
    """Convert Landsat 8/9 Collection 2 Level 2 ST_B10 DN to Celsius."""
    kelvin = st_b10 * 0.00341802 + 149.0
    return kelvin - 273.15


def landsat_backup_ndvi(sr_b5: float, sr_b4: float) -> float:
    """Compute backup NDVI from Landsat 8/9 SR_B5 and SR_B4."""
    nir = sr_b5 * 0.0000275 - 0.2
    red = sr_b4 * 0.0000275 - 0.2
    denom = nir + red
    if denom == 0:
        return 0.0
    return max(-1.0, min(1.0, (nir - red) / denom))


def modis_lst_celsius(lst_day_1km: float) -> float:
    """Convert MODIS/061/MOD11A1 LST_Day_1km DN to Celsius."""
    return lst_day_1km * 0.02 - 273.15


def min_max_normalize(values: Sequence[float]) -> list[float]:
    if not values:
        return []
    lo, hi = min(values), max(values)
    if math.isclose(hi, lo):
        return [0.5 for _ in values]
    return [(v - lo) / (hi - lo) for v in values]


def compute_hotspot_flags(lst_values: Sequence[float], ndvi_values: Sequence[float]) -> list[bool]:
    """Hotspot when ward mean LST >= city mean + 1 SD AND mean NDVI < city median."""
    if not lst_values or len(lst_values) != len(ndvi_values):
        return []
    mean_lst = sum(lst_values) / len(lst_values)
    sd_lst = stdev(lst_values) if len(lst_values) > 1 else 0.0
    med_ndvi = median(ndvi_values)
    threshold_lst = mean_lst + sd_lst
    return [(lst >= threshold_lst) and (ndvi < med_ndvi) for lst, ndvi in zip(lst_values, ndvi_values)]


def compute_priority_scores(
    lst_values: Sequence[float],
    ndvi_values: Sequence[float],
    pop_density_values: Sequence[float],
    vulnerable_counts: Sequence[int],
) -> list[float]:
    settings = get_settings()
    n_lst = min_max_normalize(lst_values)
    n_ndvi = min_max_normalize(ndvi_values)
    n_pop = min_max_normalize(pop_density_values)
    n_vuln = min_max_normalize([float(v) for v in vulnerable_counts])

    scores = []
    for l_val, nd_val, p_val, v_val in zip(n_lst, n_ndvi, n_pop, n_vuln):
        score = 100.0 * (
            settings.priority_weight_lst * l_val
            + settings.priority_weight_ndvi * (1.0 - nd_val)
            + settings.priority_weight_pop * p_val
            + settings.priority_weight_vulnerable * v_val
        )
        scores.append(round(max(0.0, min(100.0, score)), 1))
    return scores


def estimate_trees_needed(
    mean_ndvi: float,
    area_km2: float,
    target_ndvi: float | None = None,
    canopy_per_tree_m2: float | None = None,
) -> int:
    settings = get_settings()
    target = target_ndvi if target_ndvi is not None else settings.target_ndvi
    canopy = canopy_per_tree_m2 if canopy_per_tree_m2 is not None else settings.canopy_per_tree_m2

    ndvi_gap = max(0.0, target - mean_ndvi)
    if ndvi_gap == 0.0 or canopy <= 0:
        return 0
    area_m2 = area_km2 * 1_000_000.0
    canopy_needed_m2 = area_m2 * (ndvi_gap / max(target, 0.1)) * 0.05
    return max(0, int(round(canopy_needed_m2 / canopy)))


NATIVE_SPECIES_MAHARASHTRA = [
    {"common": "Neem", "scientific": "Azadirachta indica", "benefit": "Drought-tolerant shade & heat resilience"},
    {"common": "Karanj", "scientific": "Pongamia pinnata", "benefit": "Urban avenue cooling & hardy root system"},
    {"common": "Arjun", "scientific": "Terminalia arjuna", "benefit": "Wide canopy for moist corridors & parks"},
    {"common": "Jamun", "scientific": "Syzygium cumini", "benefit": "Dense evergreen canopy & biodiversity support"},
]


def compute_plantation_plan(
    mean_ndvi: float,
    tree_cover_pct: float,
    area_km2: float,
    plantable_fraction: float | None = None,
) -> dict:
    """Compute transparent plantation suitability, area exclusions, species, and cost estimates."""
    settings = get_settings()
    area_ha = round(area_km2 * 100.0, 2)
    # Estimate non-built, non-canopy open/sparse fraction conservatively when land-cover mask is unavailable
    if plantable_fraction is not None:
        usable_frac = max(0.0, min(1.0, plantable_fraction))
        exclusion_note = "Derived from ESA WorldCover open/bare/shrub classes (excludes buildings & water)."
    else:
        usable_frac = max(0.02, min(0.25, (1.0 - tree_cover_pct / 100.0) * 0.08))
        exclusion_note = "Conservative 8% non-canopy estimate (building/road footprint mask unavailable for this unit)."

    plantable_ha = round(area_ha * usable_frac, 2)
    spacing_m2 = settings.canopy_per_tree_m2  # e.g. 20 m2 effective canopy / ~4.5m x 4.5m spacing
    trees = estimate_trees_needed(mean_ndvi, area_km2)
    # Cap trees by physical plantable area at assumed spacing
    max_physical_trees = int((plantable_ha * 10_000.0) / max(spacing_m2, 1.0))
    trees_recommended = min(trees, max_physical_trees) if max_physical_trees > 0 else trees

    # Indicative municipal sapling + tree-guard cost (INR 350/tree) & 3-yr maintenance (INR 600/tree)
    plant_cost_inr = trees_recommended * 350
    maint_cost_3yr_inr = trees_recommended * 600

    reasoning = (
        f"Area {area_ha} ha, mean NDVI {mean_ndvi:.2f} (target {settings.target_ndvi:.2f}), "
        f"tree cover {tree_cover_pct:.1f}%. Est. plantable area {plantable_ha} ha at {spacing_m2:.0f} m²/tree spacing "
        f"yields ~{trees_recommended:,} trees. {exclusion_note}"
    )

    return {
        "area_ha": area_ha,
        "plantable_area_ha": plantable_ha,
        "trees_needed": trees_recommended,
        "spacing_m2_per_tree": spacing_m2,
        "target_ndvi": settings.target_ndvi,
        "estimated_plantation_cost_inr": plant_cost_inr,
        "estimated_maintenance_3yr_inr": maint_cost_3yr_inr,
        "cost_basis": "Indicative benchmark: INR 350/sapling+guard + INR 600/3-yr watering & care (estimate).",
        "recommended_species": NATIVE_SPECIES_MAHARASHTRA,
        "reasoning": reasoning,
        "status": "candidate_estimate",
    }


def compute_health_score(
    tree_cover_pct: float,
    hotspot_area_pct: float,
    mean_ndvi: float,
    uhi_intensity: float,
) -> tuple[int, str, dict[str, float]]:
    tree_score = min(100.0, (tree_cover_pct / 33.0) * 100.0)
    hotspot_score = max(0.0, 100.0 - hotspot_area_pct * 2.0)
    ndvi_score = max(0.0, min(100.0, (mean_ndvi / 0.5) * 100.0))
    uhi_score = max(0.0, min(100.0, 100.0 - max(0.0, uhi_intensity) * 12.0))

    total = round(0.35 * tree_score + 0.25 * hotspot_score + 0.20 * ndvi_score + 0.20 * uhi_score)
    total = max(0, min(100, total))

    if total <= 39:
        label = "Critical"
    elif total <= 69:
        label = "Needs attention"
    else:
        label = "Healthy"

    components = {
        "tree_cover_score": round(tree_score, 1),
        "hotspot_score": round(hotspot_score, 1),
        "ndvi_score": round(ndvi_score, 1),
        "uhi_score": round(uhi_score, 1),
    }
    return total, label, components
