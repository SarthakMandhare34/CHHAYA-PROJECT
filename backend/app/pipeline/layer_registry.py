from app.seasons import resolve_period_dates

NDVI_PALETTE = [
    "6E4B2A",  # -0.2 to 0.0: Brown / earthy (non-vegetated / very low)
    "A68A5B",  # 0.0 boundary
    "E9D985",  # 0.0 to 0.2: Light beige/yellow (bare / sparse)
    "9CCB4B",  # 0.2 to 0.4: Yellow-green (moderate)
    "2E8B57",  # 0.4 to 0.6: Medium green (healthy)
    "0B4F28",  # 0.6 to 1.0: Dark green (dense)
]

LAYER_REGISTRY = {
    "ndvi": {
        "id": "ndvi",
        "label": "NDVI vegetation",
        "data_source": "Sentinel-2",
        "vis": {"min": -0.2, "max": 0.8, "palette": NDVI_PALETTE},
        "legend": [
            {"range": "< 0.0", "label": "Non-vegetated / very low", "color": "#6E4B2A"},
            {"range": "0.0–0.2", "label": "Sparse vegetation / bare", "color": "#E9D985"},
            {"range": "0.2–0.4", "label": "Moderate vegetation", "color": "#9CCB4B"},
            {"range": "0.4–0.6", "label": "Healthy vegetation", "color": "#2E8B57"},
            {"range": "0.6–1.0", "label": "Dense vegetation", "color": "#0B4F28"},
        ],
    },
    "lst": {
        "id": "lst",
        "label": "Land surface temperature",
        "data_source": "Landsat 8/9",
        # Adapted from ee-palettes ColorBrewer RdYlBu (reversed: cool blue -> extreme red)
        "vis": {"min": 30.0, "max": 44.0, "palette": ["313695", "74ADD1", "FEE090", "FDAE61", "F46D43", "A50026"]},
        "legend": [
            {"range": "< 30°C", "label": "Cooler surface", "color": "#313695"},
            {"range": "30–34°C", "label": "Low-moderate", "color": "#74ADD1"},
            {"range": "34–37°C", "label": "Moderate", "color": "#FEE090"},
            {"range": "37–40°C", "label": "Warm", "color": "#FDAE61"},
            {"range": "40–42°C", "label": "High heat", "color": "#F46D43"},
            {"range": "> 42°C", "label": "Extreme heat", "color": "#A50026"},
        ],
    },
}


WORLDCOVER_CLASSES: dict[int, str] = {
    10: "Tree cover",
    20: "Shrubland",
    30: "Grassland",
    40: "Cropland",
    50: "Built-up",
    60: "Bare / sparse vegetation",
    70: "Snow and ice",
    80: "Permanent water bodies",
    90: "Herbaceous wetland",
    95: "Mangroves",
    100: "Moss and lichen",
}


def classify_ndvi_detail(ndvi: float | None, land_cover_code: int | None = None) -> tuple[str, str]:
    """Return (ndvi_class, hex_swatch) matching the 5 canonical CHHAYA classes."""
    if land_cover_code == 80 or (ndvi is not None and ndvi < 0.0):
        return "Water", "#6E4B2A"
    if ndvi is None:
        return "Unavailable", "#94A3B8"
    if ndvi < 0.15:
        return "Bare or built-up", "#A68A5B"
    if ndvi < 0.28:
        return "Sparse", "#E9D985"
    if ndvi < 0.45:
        return "Moderate", "#9CCB4B"
    return "Dense", "#0B4F28"
