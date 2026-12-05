import pytest

from app.pipeline.metrics import (
    compute_health_score,
    compute_hotspot_flags,
    compute_priority_scores,
    estimate_trees_needed,
    landsat_backup_ndvi,
    landsat_lst_celsius,
    modis_lst_celsius,
    sentinel2_ndvi,
)


def test_sentinel2_ndvi():
    assert sentinel2_ndvi(0.4, 0.1) == pytest.approx(0.6)
    assert sentinel2_ndvi(0.0, 0.0) == 0.0


def test_landsat_lst_celsius():
    # ST_B10 = 45000 -> 45000 * 0.00341802 + 149.0 - 273.15 = 29.6609
    assert landsat_lst_celsius(45000) == pytest.approx(29.6609, rel=1e-4)


def test_landsat_backup_ndvi():
    ndvi = landsat_backup_ndvi(20000, 10000)
    assert -1.0 <= ndvi <= 1.0
    assert ndvi > 0.0


def test_modis_lst_celsius():
    # 15000 * 0.02 - 273.15 = 26.85
    assert modis_lst_celsius(15000) == pytest.approx(26.85)


def test_hotspot_rule():
    # Ward 0 is hottest (>= mean + 1 SD) and below median NDVI
    lst = [43.0, 35.0, 34.0, 33.0]
    ndvi = [0.10, 0.25, 0.30, 0.35]
    flags = compute_hotspot_flags(lst, ndvi)
    assert flags == [True, False, False, False]


def test_priority_scores_bounds():
    scores = compute_priority_scores(
        lst_values=[42.0, 34.0],
        ndvi_values=[0.12, 0.40],
        pop_density_values=[20000.0, 5000.0],
        vulnerable_counts=[5, 1],
    )
    assert scores[0] == 100.0
    assert scores[1] == 0.0


def test_estimate_trees_needed():
    assert estimate_trees_needed(0.45, 2.0) == 0
    assert estimate_trees_needed(0.15, 2.0) > 0


def test_health_score_labels():
    score, label, comp = compute_health_score(35.0, 5.0, 0.45, 1.0)
    assert score >= 70
    assert label == "Healthy"
    assert "tree_cover_score" in comp

    score_low, label_low, _ = compute_health_score(5.0, 45.0, 0.10, 7.0)
    assert score_low <= 39
    assert label_low == "Critical"
