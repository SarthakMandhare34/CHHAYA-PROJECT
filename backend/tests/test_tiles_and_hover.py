import json
from pathlib import Path
from unittest.mock import AsyncMock, patch

import numpy as np
import pytest
import rasterio
from fastapi.testclient import TestClient
from rasterio.enums import Resampling
from rasterio.shutil import copy as rio_copy
from rasterio.transform import from_bounds

from app.main import app
from app.scripts.seed import seed
from app.services import cog_service, external_apis
from app.services.tile_cache import TileCacheManager, deg2tile, tiles_for_bbox

seed()
client = TestClient(app)


def _make_test_cog(cogs_dir: Path, place_key: str = "testcity", period: str = "summer") -> Path:
    cogs_dir.mkdir(parents=True, exist_ok=True)
    # Cover Mumbai center [72.80, 19.00, 72.95, 19.15] in EPSG:4326 or EPSG:3857
    from pyproj import Transformer

    tr = Transformer.from_crs("EPSG:4326", "EPSG:3857", always_xy=True)
    minx, miny = tr.transform(72.80, 19.00)
    maxx, maxy = tr.transform(72.95, 19.15)
    w, h = 128, 128
    transform = from_bounds(minx, miny, maxx, maxy, w, h)

    ndvi = np.full((h, w), 0.36, dtype=np.float32)
    lst = np.full((h, w), 38.4, dtype=np.float32)
    lc = np.full((h, w), 50.0, dtype=np.float32)  # Built-up

    # Top-left quadrant: water (masked NDVI = -9999, WorldCover = 80)
    ndvi[:32, :32] = -9999.0
    lc[:32, :32] = 80.0
    # Top-right quadrant: cloud-masked NDVI & LST = -9999, WorldCover = 10
    ndvi[:32, 96:] = -9999.0
    lst[:32, 96:] = -9999.0
    lc[:32, 96:] = 10.0

    raw = cogs_dir / f"{place_key}_{period}.raw.tif"
    tif = cogs_dir / f"{place_key}_{period}.tif"
    meta = cogs_dir / f"{place_key}_{period}.meta.json"
    with rasterio.open(
        raw,
        "w",
        driver="GTiff",
        height=h,
        width=w,
        count=3,
        dtype="float32",
        crs="EPSG:3857",
        transform=transform,
        nodata=-9999.0,
        tiled=True,
        blockxsize=64,
        blockysize=64,
    ) as dst:
        dst.write(ndvi, 1)
        dst.write(lst, 2)
        dst.write(lc, 3)
        dst.build_overviews([2, 4], Resampling.nearest)

    rio_copy(raw, tif, driver="GTiff", tiled=True, blockxsize=64, blockysize=64, compress="DEFLATE", copy_src_overviews=True)
    raw.unlink(missing_ok=True)
    meta.write_text(
        json.dumps(
            {
                "place_key": place_key,
                "period": period,
                "bounds": [72.80, 19.00, 72.95, 19.15],
                "start_date": "2026-03-01",
                "end_date": "2026-05-31",
                "image_date": "2026-05-24",
                "lst_image_date": "2026-05-20",
                "s2_scene_count": 12,
                "landsat_scene_count": 6,
                "lst_source": "Landsat 8/9",
                "satellite": "Sentinel-2",
                "confidence": "high",
                "status": "ready",
            }
        ),
        encoding="utf-8",
    )
    return tif


def test_tile_cache_memory_disk_and_prewarm_coords(tmp_path: Path):
    mgr = TileCacheManager(cache_dir=tmp_path)
    etag = mgr.put_cached("mumbai", "summer", "ndvi", 512, "webp", 11, 1438, 913, b"tile-bytes", "cog_titiler")
    assert etag

    hit1 = mgr.get_cached("mumbai", "summer", "ndvi", 512, "webp", 11, 1438, 913)
    assert hit1 is not None
    assert hit1[0] == b"tile-bytes"
    assert hit1[2] == "HIT-MEM"

    # Evict L1 memory cache and verify L2 disk hit works
    mgr._mem.clear()
    hit2 = mgr.get_cached("mumbai", "summer", "ndvi", 512, "webp", 11, 1438, 913)
    assert hit2 is not None
    assert hit2[0] == b"tile-bytes"
    assert hit2[2] == "HIT-DISK"

    mgr.metrics.record("MISS-COG", 18.0)
    mgr.metrics.record("HIT-MEM", 0.5)
    snap = mgr.metrics.snapshot()
    assert snap["hit_rate_pct"] == 50.0
    assert snap["p50_ms"] > 0

    coords = tiles_for_bbox([72.775, 18.89, 72.99, 19.27], min_zoom=8, max_zoom=12)
    assert any(z == 8 for z, _, _ in coords)
    assert any(z == 12 for z, _, _ in coords)


def test_cog_tile_and_point_reading(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setattr(cog_service, "COGS_DIR", tmp_path)
    _make_test_cog(tmp_path, "testcity", "summer")

    x, y = deg2tile(19.076, 72.875, 11)
    webp_bytes = cog_service.render_cog_tile("testcity", "summer", "ndvi", 11, x, y, tile_size=512, fmt="webp")
    assert webp_bytes is not None
    assert webp_bytes[:4] == b"RIFF"

    png_bytes = cog_service.render_cog_tile("testcity", "summer", "lst", 11, x, y, tile_size=256, fmt="png")
    assert png_bytes is not None
    assert png_bytes[:8] == b"\x89PNG\r\n\x1a\n"

    # Center point -> valid NDVI, LST, WorldCover Built-up
    pt_ok = cog_service.query_cog_point(19.075, 72.875, "summer", place_key="testcity")
    assert pt_ok is not None
    assert pt_ok["ndvi"] == pytest.approx(0.36, abs=0.01)
    assert pt_ok["ndvi_class"] == "Moderate"
    assert pt_ok["lst_celsius"] == pytest.approx(38.4, abs=0.2)
    assert pt_ok["land_cover"] == "Built-up"
    assert pt_ok["image_date"] == "2026-05-24"
    assert pt_ok["no_data"] is False

    # Water pixel (top-left of test COG) -> clear no_data water reason
    pt_water = cog_service.query_cog_point(19.135, 72.815, "summer", place_key="testcity")
    assert pt_water is not None
    assert pt_water["no_data"] is True
    assert pt_water["no_data_reason"] == "water"
    assert pt_water["ndvi_class"] == "Water"

    # Cloud-masked pixel (top-right of test COG) -> clear no_data cloud_masked reason
    pt_cloud = cog_service.query_cog_point(19.135, 72.935, "summer", place_key="testcity")
    assert pt_cloud is not None
    assert pt_cloud["no_data"] is True
    assert pt_cloud["no_data_reason"] == "cloud_masked"


def test_tile_endpoint_cache_etag_and_hover_point(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setattr(cog_service, "COGS_DIR", tmp_path)
    test_cache = TileCacheManager(cache_dir=tmp_path / "cache")
    monkeypatch.setattr("app.services.gee_tiles.tile_cache_manager", test_cache)
    monkeypatch.setattr("app.api.v1.routes.tile_cache_manager", test_cache)
    monkeypatch.setattr("app.services.cog_service.tile_cache_manager", test_cache)

    _make_test_cog(tmp_path, "testcity", "summer")
    x, y = deg2tile(19.075, 72.875, 11)

    r1 = client.get(f"/api/v1/tiles/testcity/summer/ndvi/11/{x}/{y}?tile_size=512&fmt=webp")
    assert r1.status_code == 200
    assert r1.headers["x-cache"] == "MISS-COG"
    assert r1.headers["x-tile-source"] == "cog_titiler"
    assert "max-age=" in r1.headers["cache-control"]
    etag = r1.headers["etag"]

    r2 = client.get(f"/api/v1/tiles/testcity/summer/ndvi/11/{x}/{y}?tile_size=512&fmt=webp")
    assert r2.status_code == 200
    assert r2.headers["x-cache"] == "HIT-MEM"

    r3 = client.get(
        f"/api/v1/tiles/testcity/summer/ndvi/11/{x}/{y}?tile_size=512&fmt=webp",
        headers={"If-None-Match": etag},
    )
    assert r3.status_code == 304

    # Hover point endpoint using COG + Mumbai ward ranking lookup
    hp = client.get("/api/v1/point?lat=19.075&lng=72.875&layers=ndvi,lst&period=summer&place_id=testcity")
    assert hp.status_code == 200
    body = hp.json()
    assert body["source_mode"] == "cog_titiler"
    assert body["ndvi"] == pytest.approx(0.36, abs=0.01)
    assert body["ndvi_class"] == "Moderate"
    assert body["image_date"] == "2026-05-24"
    assert body["ward"] is not None
    assert body["ward"]["rank"] >= 1


def test_weather_point_cached_per_1km_cell(monkeypatch: pytest.MonkeyPatch):
    external_apis._weather_cache.clear()
    mock_meteo = AsyncMock()
    mock_meteo.status_code = 200
    mock_meteo.raise_for_status = lambda: None
    mock_meteo.json = lambda: {"current": {"temperature_2m": 31.5, "relative_humidity_2m": 62}}

    mock_aq = AsyncMock()
    mock_aq.status_code = 200
    mock_aq.raise_for_status = lambda: None
    mock_aq.json = lambda: {"current": {"us_aqi": 88, "pm2_5": 24.1}}

    calls = 0

    class DummyClient:
        def __init__(self, *a, **kw):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *a):
            return False

        async def get(self, url, **kwargs):
            nonlocal calls
            calls += 1
            return mock_meteo if "forecast" in url else mock_aq

    monkeypatch.setattr("app.services.external_apis.httpx.AsyncClient", DummyClient)

    r1 = client.get("/api/v1/weather/point?lat=19.0760&lng=72.8610")
    assert r1.status_code == 200
    assert r1.json()["cached"] is False
    assert r1.json()["air_temp_celsius"] == 31.5
    assert "fetched_at" in r1.json()
    assert calls == 2

    # Second click ~200m away inside the same ~1 km cell must hit cache (no Open-Meteo call)
    r2 = client.get("/api/v1/weather/point?lat=19.0768&lng=72.8622")
    assert r2.status_code == 200
    assert r2.json()["cached"] is True
    assert r2.json()["cell_key"] == r1.json()["cell_key"]
    assert calls == 2
