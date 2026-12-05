import json
from unittest.mock import MagicMock, patch

from fastapi.testclient import TestClient

from app.main import app
from app.services.cooling_engine import (
    _RECOMMENDATION_CACHE,
    _collect_overpass_infrastructure,
    generate_cooling_recommendations,
)
from app.services.geo_focus import resolve_focus


SAMPLE_STATS = {
    "ndvi_mean": 0.14,
    "ndvi_min": 0.04,
    "ndvi_max": 0.41,
    "lst_mean": 41.2,
    "lst_min": 36.0,
    "lst_p90": 43.4,
    "lst_max": 44.5,
    "tree_cover_pct": 6.2,
    "bare_or_built_pct": 68.0,
    "hotspot_share": 0.35,
    "plantable_ha_total": 18.0,
    "building_footprints_available": True,
    "mask_confidence": "high",
    "water_dominated": False,
    "water_fraction": 0.02,
    "vs_surroundings": {"ring_radius_km": 6.0, "ndvi_delta": -0.08, "lst_delta": 2.4},
    "satellites": ["Sentinel-2", "Landsat 8/9"],
    "confidence": "high",
    "lst_confidence": "high",
}

SAMPLE_GIS = {
    "ndmi_mean": -0.09,
    "ndwi_mean": -0.18,
    "bsi_mean": 0.14,
    "built_up_pct": 64.5,
    "worldcover_tree_pct": 6.2,
    "grass_bare_pct": 12.4,
    "wetland_pct": 0.0,
    "open_buildings_sample_count": 500,
    "open_buildings_capped": True,
    "gee_indices_available": True,
}

SAMPLE_INFRA = {
    "available": True,
    "road_segments_count": 48,
    "arterial_roads": ["LBS Marg", "Station Road"],
    "civic_amenities_count": 14,
    "parks_mapped_count": 2,
    "note": "Derived from OpenStreetMap Overpass.",
}


def test_overpass_infra_parses_roads_and_landmarks():
    fake_cache = {
        "success": True,
        "roads": [
            {"name": "Station Road", "tags": {"highway": "primary"}},
            {"name": "Link Lane", "tags": {"highway": "residential"}},
        ],
        "landmarks": [
            {"name": "Civic Hospital", "tags": {"amenity": "hospital"}},
            {"name": "Central Park", "tags": {"leisure": "park"}},
        ],
    }
    with patch("app.services.cooling_engine.load_place_cache", return_value=fake_cache):
        infra = _collect_overpass_infrastructure(19.21, 73.09, 3.0)
    assert infra["available"] is True
    assert infra["road_segments_count"] == 2
    assert "Station Road" in infra["arterial_roads"]
    assert infra["civic_amenities_count"] == 1
    assert infra["parks_mapped_count"] == 1


@patch("app.services.cooling_engine._call_groq_chat", return_value=(None, "template"))
@patch("app.services.cooling_engine._collect_overpass_infrastructure", return_value=SAMPLE_INFRA)
@patch("app.services.cooling_engine._safe_compute_gis", return_value=SAMPLE_GIS)
@patch("app.services.cooling_engine.get_local_stage2_stats", return_value=SAMPLE_STATS)
@patch("app.services.cooling_engine.build_units_geojson", return_value={"type": "FeatureCollection", "features": []})
def test_fallback_recommends_alternatives_when_ground_limited(*_mocks):
    _RECOMMENDATION_CACHE.clear()
    focus = resolve_focus(19.2112, 73.0911, 3.0)
    res = generate_cooling_recommendations(focus, period="summer", place_name="Dombivli East")

    assert res.ai_generated is False
    assert res.fallback_used is True
    assert res.fallback_message is not None
    assert 0 <= res.cooling_priority_score <= 100
    assert 0 <= res.plantation_suitability_score <= 100
    assert res.plantation_suitability_score < 45
    names = [r.name for r in res.recommended_interventions]
    assert "Cool Roofs / Reflective Roof Coatings" in names
    assert "Rooftop Gardens" in names
    assert all(r.estimated_cost is None for r in res.recommended_interventions)
    assert any("soil" in m.lower() for m in res.missing_information)
    assert res.measured_inputs["ndmi"]["mean"] == -0.09
    assert res.measured_inputs["bsi"]["mean"] == 0.14


@patch("app.services.cooling_engine._collect_overpass_infrastructure", return_value=SAMPLE_INFRA)
@patch("app.services.cooling_engine._safe_compute_gis", return_value=SAMPLE_GIS)
@patch("app.services.cooling_engine.get_local_stage2_stats", return_value=SAMPLE_STATS)
@patch("app.services.cooling_engine.build_units_geojson", return_value={"type": "FeatureCollection", "features": []})
def test_groq_llm_response_validated_and_backend_authority_enforced(*_mocks):
    _RECOMMENDATION_CACHE.clear()
    focus = resolve_focus(19.2112, 73.0911, 3.0)
    zone = {
        "id": "hex-123",
        "name": "Station Market",
        "priority_score": 88.4,
        "plantable_ha": 0.42,
        "area_ha": 10.5,
        "lst_celsius": 42.1,
        "mean_ndvi": 0.12,
        "trees_needed": 210,
    }
    # LLM tries to alter scores & invent a cost; backend guardrails must restore backend truth
    llm_json = json.dumps({
        "location": "Wrong Name",
        "cooling_priority_score": 10,
        "plantation_suitability_score": 99,
        "overall_assessment": "Severe heat load with constrained ground space; combine cool roofs with rooftop validation.",
        "recommended_interventions": [
            {
                "name": "Cool Roofs / Reflective Roof Coatings",
                "category": "Building Envelope",
                "priority": "High",
                "feasibility": "High near-term feasibility",
                "reason": "Daytime LST reaches 42.1 °C over dense built-up cover.",
                "problem_addressed": "Solar heat absorption on unshaded concrete roofs.",
                "requirements": ["High-SRI coating", "Roof cleaning"],
                "water_requirements": "Minimal washing only.",
                "estimated_cost": "$50,000 fabricated",
                "maintenance": "Annual roof wash.",
                "expected_benefits": "Lowers rooftop surface temperature.",
                "evidence_limitations": "Roof material type unverified via satellite.",
                "validation_required": True,
                "field_verification": ["Inspect concrete roof surface"],
            }
        ],
        "missing_information": ["Municipal budget cap"],
        "next_actions": ["Audit civic roof surfaces"],
    })
    with patch("app.services.cooling_engine._call_groq_chat", return_value=(llm_json, "llama-3.3-70b-versatile")):
        res = generate_cooling_recommendations(focus, period="summer", place_name="Dombivli East", zone=zone)

    assert res.ai_generated is True
    assert res.fallback_used is False
    assert res.model_used == "llama-3.3-70b-versatile"
    assert res.cooling_priority_score == 88  # Enforced from backend zone priority_score
    assert res.plantation_suitability_score != 99  # Enforced from backend calculation
    assert res.location == "Station Market (Dombivli East)"
    assert res.recommended_interventions[0].estimated_cost is None  # Stripped fabricated cost
    assert "Municipal budget cap" in res.missing_information
    assert any("structural" in m.lower() for m in res.missing_information)


@patch("app.services.cooling_engine._call_groq_chat", return_value=("{bad json", "llama-3.3-70b-versatile"))
@patch("app.services.cooling_engine._collect_overpass_infrastructure", return_value=SAMPLE_INFRA)
@patch("app.services.cooling_engine._safe_compute_gis", return_value=SAMPLE_GIS)
@patch("app.services.cooling_engine.get_local_stage2_stats", return_value=SAMPLE_STATS)
@patch("app.services.cooling_engine.build_units_geojson", return_value={"type": "FeatureCollection", "features": []})
def test_invalid_groq_json_triggers_clean_fallback_via_api(*_mocks):
    _RECOMMENDATION_CACHE.clear()
    client = TestClient(app)
    resp = client.post(
        "/api/v1/local/cooling-recommendations",
        json={"lat": 19.2112, "lng": 73.0911, "r": 3.0, "period": "summer", "name": "Dombivli East"},
    )
    assert resp.status_code == 200
    body = resp.json()
    assert body["ai_generated"] is False
    assert body["fallback_used"] is True
    assert body["location"] == "Dombivli East"
    assert len(body["recommended_interventions"]) >= 3
