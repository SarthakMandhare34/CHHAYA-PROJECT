import logging
import time
from typing import Any

import ee

from app.config import get_settings

logger = logging.getLogger(__name__)


def init_ee() -> None:
    """Initialize Google Earth Engine using service account or interactive credentials."""
    settings = get_settings()
    if settings.gee_service_account and settings.gee_key_file:
        credentials = ee.ServiceAccountCredentials(settings.gee_service_account, settings.gee_key_file)
        ee.Initialize(credentials=credentials, project=settings.gee_project or None)
        logger.info("Initialized Earth Engine with service account.")
    else:
        ee.Initialize(project=settings.gee_project or None)
        logger.info("Initialized Earth Engine with default/interactive credentials.")


def with_retry(fn, retries: int = 3, base_delay: float = 2.0) -> Any:
    for attempt in range(retries):
        try:
            return fn()
        except Exception as exc:
            if attempt == retries - 1:
                raise
            delay = base_delay * (2**attempt)
            logger.warning("GEE call failed (%s), retrying in %.1fs...", exc, delay)
            time.sleep(delay)


def mask_s2_clouds(image: ee.Image) -> ee.Image:
    """Mask Sentinel-2 SR clouds, shadows, water (SCL 6) and NoData (0,1) while keeping only NDVI."""
    prob = ee.Image(image.get("cloud_prob")).select("probability")
    scl = image.select("SCL")
    # Drop: 0 (no data), 1 (saturated/defective), 3 (cloud shadow), 6 (water), 8-11 (clouds/cirrus/snow)
    clear_scl = (
        scl.neq(0)
        .And(scl.neq(1))
        .And(scl.neq(3))
        .And(scl.neq(6))
        .And(scl.neq(8))
        .And(scl.neq(9))
        .And(scl.neq(10))
        .And(scl.neq(11))
    )
    mask = prob.lt(40).And(clear_scl)
    ndvi = image.normalizedDifference(["B8", "B4"]).rename("NDVI")
    return ndvi.updateMask(mask)


def build_s2_ndvi_composite(aoi: ee.Geometry, start_date: str, end_date: str) -> tuple[ee.Image, int]:
    img, count, _ = build_s2_ndvi_with_meta(aoi, start_date, end_date)
    return img, count


def build_s2_ndvi_with_meta(aoi: ee.Geometry, start_date: str, end_date: str) -> tuple[ee.Image, int, str | None]:
    """Build cloud-masked S2 median NDVI composite selecting only needed bands; returns (img, count, latest_iso_date)."""
    s2 = (
        ee.ImageCollection("COPERNICUS/S2_SR_HARMONIZED")
        .filterBounds(aoi)
        .filterDate(start_date, end_date)
        .filter(ee.Filter.lt("CLOUDY_PIXEL_PERCENTAGE", 75))
        .select(["B4", "B8", "SCL"])
    )
    s2_prob = (
        ee.ImageCollection("COPERNICUS/S2_CLOUD_PROBABILITY")
        .filterBounds(aoi)
        .filterDate(start_date, end_date)
        .select(["probability"])
    )
    joined = ee.Join.saveFirst("cloud_prob").apply(
        primary=s2,
        secondary=s2_prob,
        condition=ee.Filter.equals(leftField="system:index", rightField="system:index"),
    )
    filtered = ee.ImageCollection(joined).filter(ee.Filter.notNull(["cloud_prob"]))
    meta = with_retry(
        lambda: ee.Dictionary(
            {
                "count": filtered.size(),
                "latest_ms": filtered.aggregate_max("system:time_start"),
            }
        ).getInfo()
    )
    count = int((meta or {}).get("count") or 0)
    latest_ms = (meta or {}).get("latest_ms")
    latest_date = None
    if latest_ms:
        from datetime import datetime, timezone

        latest_date = datetime.fromtimestamp(float(latest_ms) / 1000.0, tz=timezone.utc).strftime("%Y-%m-%d")

    col = filtered.map(mask_s2_clouds)
    return col.median(), count, latest_date


def mask_landsat_lst(image: ee.Image) -> ee.Image:
    """Mask Landsat 8/9 C2 L2 using QA_PIXEL (cloud/shadow/cirrus/snow) & QA_RADSAT (saturation), returning LST_C."""
    qa = image.select("QA_PIXEL")
    # Bits 1 (dilated cloud), 2 (cirrus), 3 (cloud), 4 (cloud shadow), 5 (snow)
    mask = (
        qa.bitwiseAnd(1 << 1).eq(0)
        .And(qa.bitwiseAnd(1 << 2).eq(0))
        .And(qa.bitwiseAnd(1 << 3).eq(0))
        .And(qa.bitwiseAnd(1 << 4).eq(0))
        .And(qa.bitwiseAnd(1 << 5).eq(0))
    )
    if image.bandNames().contains("QA_RADSAT"):
        mask = mask.And(image.select("QA_RADSAT").eq(0))
    lst_c = image.select("ST_B10").multiply(0.00341802).add(149.0).subtract(273.15).rename("LST_C")
    return lst_c.updateMask(mask)


def build_landsat_lst_composite(aoi: ee.Geometry, start_date: str, end_date: str) -> tuple[ee.Image, int]:
    img, count, _ = build_landsat_lst_with_meta(aoi, start_date, end_date)
    return img, count


def build_landsat_lst_with_meta(aoi: ee.Geometry, start_date: str, end_date: str) -> tuple[ee.Image, int, str | None]:
    """Build cloud-masked Landsat 8/9 median LST composite selecting only ST_B10 and QA_PIXEL."""
    l8 = (
        ee.ImageCollection("LANDSAT/LC08/C02/T1_L2")
        .filterBounds(aoi)
        .filterDate(start_date, end_date)
        .select(["ST_B10", "QA_PIXEL", "QA_RADSAT"])
    )
    l9 = (
        ee.ImageCollection("LANDSAT/LC09/C02/T1_L2")
        .filterBounds(aoi)
        .filterDate(start_date, end_date)
        .select(["ST_B10", "QA_PIXEL", "QA_RADSAT"])
    )
    raw = l8.merge(l9)
    meta = with_retry(
        lambda: ee.Dictionary(
            {
                "count": raw.size(),
                "latest_ms": raw.aggregate_max("system:time_start"),
            }
        ).getInfo()
    )
    count = int((meta or {}).get("count") or 0)
    latest_ms = (meta or {}).get("latest_ms")
    latest_date = None
    if latest_ms:
        from datetime import datetime, timezone

        latest_date = datetime.fromtimestamp(float(latest_ms) / 1000.0, tz=timezone.utc).strftime("%Y-%m-%d")

    merged = raw.map(mask_landsat_lst)
    return merged.median(), count, latest_date


def build_landsat_anomaly_lst(
    aoi: ee.Geometry,
    start_date: str,
    end_date: str,
) -> tuple[ee.Image, ee.Image, int, str | None, float | None]:
    """Build date-bias-corrected anomaly LST composite + raw median level image.

    For each Landsat scene, subtracts the scene's mean LST over `aoi`, takes the
    median of anomalies, and adds back the median of per-scene means as reference level.
    """
    l8 = (
        ee.ImageCollection("LANDSAT/LC08/C02/T1_L2")
        .filterBounds(aoi)
        .filterDate(start_date, end_date)
        .select(["ST_B10", "QA_PIXEL", "QA_RADSAT"])
    )
    l9 = (
        ee.ImageCollection("LANDSAT/LC09/C02/T1_L2")
        .filterBounds(aoi)
        .filterDate(start_date, end_date)
        .select(["ST_B10", "QA_PIXEL", "QA_RADSAT"])
    )
    raw = l8.merge(l9)
    meta = with_retry(
        lambda: ee.Dictionary(
            {
                "count": raw.size(),
                "latest_ms": raw.aggregate_max("system:time_start"),
            }
        ).getInfo()
    )
    count = int((meta or {}).get("count") or 0)
    latest_ms = (meta or {}).get("latest_ms")
    latest_date = None
    if latest_ms:
        from datetime import datetime, timezone

        latest_date = datetime.fromtimestamp(float(latest_ms) / 1000.0, tz=timezone.utc).strftime("%Y-%m-%d")

    lst_col = raw.map(mask_landsat_lst)
    raw_median = lst_col.median().rename("LST_C")
    if count == 0:
        return raw_median, raw_median, 0, latest_date, None

    def _to_anomaly(img: ee.Image) -> ee.Image:
        mean_dict = img.reduceRegion(ee.Reducer.mean(), aoi, scale=120, maxPixels=1e6)
        sc_val = mean_dict.get("LST_C")
        sc_num = ee.Number(ee.Algorithms.If(ee.Algorithms.IsEqual(sc_val, None), 0, sc_val))
        return img.subtract(sc_num).toFloat().set("scene_mean", sc_val).rename("LST_C")

    anom_col = lst_col.map(_to_anomaly).filter(ee.Filter.notNull(["scene_mean"]))
    scene_means = with_retry(lambda: anom_col.aggregate_array("scene_mean").getInfo()) or []
    valid_means = sorted(float(v) for v in scene_means if v is not None)
    if not valid_means:
        return raw_median, raw_median, count, latest_date, None

    mid = len(valid_means) // 2
    ref_level = valid_means[mid] if len(valid_means) % 2 == 1 else (valid_means[mid - 1] + valid_means[mid]) / 2.0
    anom_median = anom_col.median().add(ref_level).rename("LST_C")
    return anom_median, raw_median, count, latest_date, round(ref_level, 2)


def build_worldcover_tree_cover(aoi: ee.Geometry) -> ee.Image:
    """Actual classified tree cover (%) from ESA WorldCover v200 (class 10 = Tree cover)."""
    wc = ee.ImageCollection("ESA/WorldCover/v200").first().clip(aoi)
    return wc.select("Map").eq(10).multiply(100).rename("tree_cover_pct")


def build_worldpop_population(aoi: ee.Geometry) -> ee.Image:
    """Population count per 100m pixel from WorldPop/GP/100m/pop (latest available year)."""
    wp = (
        ee.ImageCollection("WorldPop/GP/100m/pop")
        .filterBounds(aoi)
        .sort("year", False)
        .first()
        .clip(aoi)
    )
    return wp.select("population").rename("population")


def build_modis_lst_composite(aoi: ee.Geometry, start_date: str, end_date: str) -> ee.Image:
    modis = (
        ee.ImageCollection("MODIS/061/MOD11A1")
        .filterBounds(aoi)
        .filterDate(start_date, end_date)
        .select("LST_Day_1km")
        .map(lambda img: img.multiply(0.02).subtract(273.15).rename("LST_C"))
    )
    return modis.median()


def reduce_wards_in_chunks(
    image: ee.Image,
    wards_fc: ee.FeatureCollection,
    reducer: ee.Reducer,
    scale: int,
    chunk_size: int = 25,
) -> list[dict]:
    """Run reduceRegions in chunks to stay within Earth Engine memory/timeout limits."""
    total = with_retry(lambda: wards_fc.size().getInfo())
    ward_list = wards_fc.toList(total)
    results: list[dict] = []
    for start in range(0, total, chunk_size):
        sub_fc = ee.FeatureCollection(ward_list.slice(start, start + chunk_size))
        reduced = with_retry(
            lambda fc=sub_fc: image.reduceRegions(
                collection=fc,
                reducer=reducer,
                scale=scale,
                tileScale=4,
            ).getInfo()
        )
        results.extend(reduced.get("features", []))
    return results
