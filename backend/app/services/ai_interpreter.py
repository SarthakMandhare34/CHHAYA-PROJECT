import json
import logging
import re
import time
from typing import Any, Literal

import httpx
from cachetools import TTLCache
from pydantic import BaseModel, Field

from app.config import get_settings

logger = logging.getLogger(__name__)

_ai_cache: TTLCache = TTLCache(maxsize=128, ttl=3600)


class KeyFinding(BaseModel):
    label: str
    value: float | int | str
    unit: str
    meaning: str


class AIReport(BaseModel):
    headline: str
    status: Literal["healthy", "moderate", "low_green", "critical"]
    summary: str
    key_findings: list[KeyFinding] = Field(default_factory=list)
    recommendations: list[str] = Field(min_length=1, max_length=5)
    caveats: list[str] = Field(default_factory=list)
    ai_generated: bool = True
    fallback_used: bool = False


def strip_links_and_html(text: str) -> str:
    no_html = re.sub(r"<[^>]+>", "", text)
    return re.sub(r"https?://\S+", "", no_html).strip()


def verify_numbers_in_report(report: AIReport, measured: dict[str, Any]) -> bool:
    """Verify every number in summary, key_findings, and recommendations exists in measured JSON."""
    allowed = set(re.findall(r"\d+(?:\.\d+)?", json.dumps(measured)))
    allowed.update({"33", "0.4", "0.40", "20", "3"})
    texts = [report.summary, *report.recommendations, *[f"{k.value} {k.meaning}" for k in report.key_findings]]
    for txt in texts:
        for num in re.findall(r"\d+(?:\.\d+)?", txt):
            if num not in allowed:
                return False
    return True


def build_template_report(measured: dict[str, Any]) -> AIReport:
    ndvi = measured["ndvi"]["mean"]
    lst = measured["lst"]["mean"]
    tree_pct = measured["tree_cover_pct"]
    trees = measured["planting_potential"]["trees_needed"]
    area_ha = measured["area_ha"]
    conf = measured["data_quality"]["confidence"]
    dates = measured["data_quality"]["image_dates"]

    if tree_pct >= 33:
        status: Literal["healthy", "moderate", "low_green", "critical"] = "healthy"
    elif ndvi >= 0.25:
        status = "moderate"
    elif ndvi >= 0.15:
        status = "low_green"
    else:
        status = "critical"

    return AIReport(
        headline=f"{status.replace('_', ' ').title()} ({area_ha} ha)",
        status=status,
        summary=(
            f"Across this {area_ha} ha area ({dates['start']} to {dates['end']}, {conf} confidence), "
            f"mean NDVI is {ndvi} and mean surface temperature is {lst}°C. "
            f"Estimated tree cover is {tree_pct}% against the 33% goal."
        ),
        key_findings=[
            KeyFinding(label="Mean NDVI", value=ndvi, unit="index", meaning="Vegetation density"),
            KeyFinding(label="Surface temp", value=lst, unit="°C", meaning="Land surface temperature"),
            KeyFinding(label="Tree cover", value=tree_pct, unit="%", meaning="Versus 33% goal"),
        ],
        recommendations=[
            f"Plant approximately {trees:,} native shade trees across bare and sparse zones.",
            "Prioritise heat-exposed corridors and areas near schools or clinics.",
            "Verify soil, utilities, and land ownership on the ground before planting.",
        ],
        caveats=[
            "Satellite estimates summarised by AI. Verify on the ground before planting decisions.",
            "Imagery reflects the latest available composite, not real-time conditions.",
        ],
        ai_generated=False,
        fallback_used=True,
    )


class GroqProvider:
    def summarize(self, measurements: dict[str, Any], language: str = "en", period: str = "summer") -> AIReport:
        settings = get_settings()
        if not settings.groq_api_key or not settings.groq_model:
            return build_template_report(measurements)

        aoi_hash = measurements.get("aoi_hash", "unknown")
        cache_key = f"{aoi_hash}:{period}:{language}:{settings.groq_model}"
        if cache_key in _ai_cache:
            return _ai_cache[cache_key]

        system_prompt = (
            f"You are an environmental data analyst. Write in language '{language}'. "
            "Use ONLY the exact numbers in the provided JSON. Never invent figures, dates, or place facts. "
            "Return valid JSON matching: {headline, status (healthy|moderate|low_green|critical), "
            "summary (120-180 words), key_findings: [{label, value, unit, meaning}], "
            "recommendations: [3 strings], caveats: [strings]}."
        )
        headers = {
            "Authorization": f"Bearer {settings.groq_api_key}",
            "Content-Type": "application/json",
        }
        body = {
            "model": settings.groq_model,
            "temperature": 0.2,
            "max_tokens": settings.ai_max_output_tokens,
            "response_format": {"type": "json_object"},
            "messages": [
                {"role": "system", "content": system_prompt},
                {"role": "user", "content": json.dumps(measurements)},
            ],
        }

        for attempt in range(2):
            try:
                t0 = time.monotonic()
                with httpx.Client(timeout=settings.ai_timeout_seconds) as client:
                    resp = client.post(f"{settings.groq_base_url.rstrip('/')}/chat/completions", headers=headers, json=body)
                if resp.status_code in (429, 500, 502, 503, 504):
                    time.sleep(1.0 * (2**attempt))
                    continue
                resp.raise_for_status()
                data = resp.json()
                usage = data.get("usage", {})
                logger.info(
                    "Groq AI call model=%s latency=%.2fs tokens=%s",
                    settings.groq_model,
                    time.monotonic() - t0,
                    usage.get("total_tokens", 0),
                )
                content = data["choices"][0]["message"]["content"]
                parsed = AIReport.model_validate_json(content)
                parsed.summary = strip_links_and_html(parsed.summary)
                if verify_numbers_in_report(parsed, measurements):
                    _ai_cache[cache_key] = parsed
                    return parsed
                logger.warning("Groq AI output failed number verification (attempt %d)", attempt + 1)
            except Exception as exc:
                logger.warning("Groq AI call failed (attempt %d): %s", attempt + 1, type(exc).__name__)

        return build_template_report(measurements)
