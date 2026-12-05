import json
from unittest.mock import MagicMock, patch

import httpx

from app.services.ai_interpreter import AIReport, GroqProvider, _ai_cache, build_template_report, verify_numbers_in_report

SAMPLE_MEASURED = {
    "aoi_hash": "abc123",
    "area_ha": 45.2,
    "ndvi": {"mean": 0.22, "min": 0.05, "max": 0.51},
    "lst": {"mean": 39.4, "max": 42.1, "buffer_mean": 37.8, "diff_vs_buffer": 1.6},
    "tree_cover_pct": 14.3,
    "tree_goal_gap_pct": 18.7,
    "planting_potential": {"trees_needed": 1200, "assumptions": {"target_ndvi": 0.4, "canopy_per_tree_m2": 20.0}},
    "data_quality": {
        "satellites": ["Sentinel-2", "Landsat 8/9"],
        "image_dates": {"start": "2025-03-01", "end": "2025-05-31"},
        "scene_count": 6,
        "confidence": "high",
        "label": "Latest available imagery",
    },
}


def test_template_fallback():
    report = build_template_report(SAMPLE_MEASURED)
    assert report.fallback_used is True
    assert report.ai_generated is False
    assert "45.2" in report.summary


def test_hallucinated_number_rejected():
    bad = AIReport(
        headline="Low green cover",
        status="low_green",
        summary="Mean NDVI is 0.22 and temperature is 99.9°C.",  # 99.9 is hallucinated
        recommendations=["Plant 1200 trees."],
    )
    assert verify_numbers_in_report(bad, SAMPLE_MEASURED) is False


@patch("app.services.ai_interpreter.get_settings")
@patch("app.services.ai_interpreter.httpx.Client")
def test_groq_valid_response(mock_client_cls, mock_settings):
    mock_settings.return_value = MagicMock(
        groq_api_key="test-key",
        groq_model="llama-3.3-70b-versatile",
        groq_base_url="https://api.groq.com/openai/v1",
        ai_timeout_seconds=10.0,
        ai_max_output_tokens=500,
    )
    valid_json = json.dumps({
        "headline": "Low green cover",
        "status": "low_green",
        "summary": "Mean NDVI is 0.22 and surface temperature is 39.4°C across 45.2 ha.",
        "key_findings": [{"label": "NDVI", "value": 0.22, "unit": "index", "meaning": "Low"}],
        "recommendations": ["Plant 1200 trees.", "Target bare land.", "Verify on ground."],
        "caveats": ["Satellite estimate."],
    })
    mock_resp = MagicMock(status_code=200)
    mock_resp.json.return_value = {"choices": [{"message": {"content": valid_json}}], "usage": {"total_tokens": 120}}
    mock_client_cls.return_value.__enter__.return_value.post.return_value = mock_resp

    report = GroqProvider().summarize(SAMPLE_MEASURED, language="en", period="summer")
    assert report.ai_generated is True
    assert report.fallback_used is False


@patch("app.services.ai_interpreter.get_settings")
@patch("app.services.ai_interpreter.httpx.Client")
def test_groq_timeout_falls_back_to_template(mock_client_cls, mock_settings):
    mock_settings.return_value = MagicMock(
        groq_api_key="test-key",
        groq_model="llama-3.3-70b-versatile",
        groq_base_url="https://api.groq.com/openai/v1",
        ai_timeout_seconds=1.0,
        ai_max_output_tokens=500,
    )
    _ai_cache.clear()
    mock_client_cls.return_value.__enter__.return_value.post.side_effect = httpx.TimeoutException("timeout")
    report = GroqProvider().summarize(SAMPLE_MEASURED, language="en", period="summer")
    assert report.fallback_used is True


@patch("app.services.ai_interpreter.get_settings")
@patch("app.services.ai_interpreter.httpx.Client")
def test_groq_429_falls_back_to_template(mock_client_cls, mock_settings):
    mock_settings.return_value = MagicMock(
        groq_api_key="test-key",
        groq_model="llama-3.3-70b-versatile",
        groq_base_url="https://api.groq.com/openai/v1",
        ai_timeout_seconds=1.0,
        ai_max_output_tokens=500,
    )
    _ai_cache.clear()
    mock_client_cls.return_value.__enter__.return_value.post.return_value = MagicMock(status_code=429)
    report = GroqProvider().summarize(SAMPLE_MEASURED, language="en", period="summer")
    assert report.fallback_used is True
