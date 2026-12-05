from unittest.mock import patch

from fastapi.testclient import TestClient

from app.main import app
from app.services.geo_focus import resolve_focus
from app.services.tree_recommender import VETTED_SPECIES_CATALOG, generate_tree_recommendations


SAMPLE_STATS = {
    "ndvi_mean": 0.18,
    "lst_mean": 41.5,
    "plantable_ha_total": 12.0,
}


def test_no_invasive_species_in_vetted_catalog():
    sci_names = {s.scientific_name.lower() for s in VETTED_SPECIES_CATALOG}
    assert "prosopis juliflora" not in sci_names
    assert "eucalyptus camaldulensis" not in sci_names


@patch("app.services.tree_recommender._lookup_gbif_occurrence", return_value={"gbif_verified": True, "gbif_taxon_key": 3190474, "local_occurrences_50km": 185})
@patch("app.services.tree_recommender.get_local_stage2_stats", return_value=SAMPLE_STATS)
@patch("app.services.tree_recommender.build_units_geojson", return_value={"type": "FeatureCollection", "features": []})
def test_tree_recommendations_api_returns_gbif_verified_species(*_mocks):
    client = TestClient(app)
    resp = client.post(
        "/api/v1/local/tree-recommendations",
        json={"lat": 19.2180, "lng": 73.0766, "r": 3.0, "period": "summer", "name": "Kopar"},
    )
    assert resp.status_code == 200
    body = resp.json()
    assert body["location"] == "Kopar"
    assert body["gbif_api_status"] == "verified_live"
    assert len(body["recommendations"]) == 4
    assert sum(r["planting_share_pct"] for r in body["recommendations"]) == 100
    first = body["recommendations"][0]
    assert first["gbif_verified"] is True
    assert first["gbif_url"] == "https://www.gbif.org/species/3190474"
    assert "Kopar" in first["why_required"]
    assert first["why_beneficial"]
    assert first["unit_total_cost_inr"] == first["unit_planting_cost_inr"] + first["unit_maintenance_3yr_inr"]
    assert body["cost_summary"]["total_3yr_budget_inr"] > 0
    assert body["cost_summary"]["total_saplings"] == sum(r["estimated_saplings"] for r in body["recommendations"])


@patch("app.services.tree_recommender._lookup_gbif_occurrence", return_value={"gbif_verified": False, "gbif_taxon_key": None, "local_occurrences_50km": None})
@patch("app.services.tree_recommender.get_local_stage2_stats", return_value=SAMPLE_STATS)
@patch("app.services.tree_recommender.build_units_geojson", return_value={"type": "FeatureCollection", "features": []})
def test_tree_recommendations_fallback_when_gbif_offline(*_mocks):
    focus = resolve_focus(19.2180, 73.0766, 3.0)
    res = generate_tree_recommendations(focus, period="summer", place_name="Kopar")
    assert res.gbif_api_status == "regional_reference_fallback"
    assert len(res.recommendations) == 4
