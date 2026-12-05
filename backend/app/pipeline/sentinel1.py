import ee


def compute_rvi(vv_linear: float, vh_linear: float) -> float:
    """Radar Vegetation Index: 4 * VH / (VV + VH)."""
    denom = vv_linear + vh_linear
    if denom <= 0:
        return 0.0
    return max(0.0, min(2.0, (4.0 * vh_linear) / denom))


def build_s1_features_composite(aoi: ee.Geometry, start_date: str, end_date: str, orbit_pass: str = "DESCENDING") -> ee.Image:
    """Build Sentinel-1 GRD IW VV/VH composite with RVI and VV/VH ratio bands."""
    s1 = (
        ee.ImageCollection("COPERNICUS/S1_GRD")
        .filterBounds(aoi)
        .filterDate(start_date, end_date)
        .filter(ee.Filter.eq("instrumentMode", "IW"))
        .filter(ee.Filter.eq("orbitProperties_pass", orbit_pass))
        .filter(ee.Filter.listContains("transmitterReceiverPolarisation", "VV"))
        .filter(ee.Filter.listContains("transmitterReceiverPolarisation", "VH"))
        .select(["VV", "VH"])
    )
    med = s1.median()
    # Convert dB to linear power for RVI
    vv_lin = ee.Image(10).pow(med.select("VV").divide(10)).rename("VV_lin")
    vh_lin = ee.Image(10).pow(med.select("VH").divide(10)).rename("VH_lin")
    rvi = vh_lin.multiply(4).divide(vv_lin.add(vh_lin)).rename("RVI")
    ratio = vv_lin.divide(vh_lin).rename("VV_VH_ratio")
    return med.addBands([rvi, ratio])


def estimate_monsoon_ndvi_with_s1(
    aoi: ee.Geometry,
    clear_s1_features: ee.Image,
    clear_s2_ndvi: ee.Image,
    monsoon_s1_features: ee.Image,
    wards_fc: ee.FeatureCollection,
) -> ee.FeatureCollection:
    """Train smileRandomForest in REGRESSION mode on clear-sky data and predict monsoon NDVI."""
    bands = ["VV", "VH", "RVI", "VV_VH_ratio"]
    training_img = clear_s1_features.select(bands).addBands(clear_s2_ndvi.rename("NDVI"))
    samples = training_img.sample(region=aoi, scale=30, numPixels=1500, seed=42)

    rf = ee.Classifier.smileRandomForest(numberOfTrees=50).setOutputMode("REGRESSION").train(
        features=samples,
        classProperty="NDVI",
        inputProperties=bands,
    )
    predicted_ndvi = monsoon_s1_features.select(bands).classify(rf).rename("ndvi_estimated")
    return predicted_ndvi.reduceRegions(collection=wards_fc, reducer=ee.Reducer.mean(), scale=30, tileScale=4)
