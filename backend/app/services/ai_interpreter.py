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
_zone_explain_cache: TTLCache = TTLCache(maxsize=256, ttl=3600)

FALLBACK_CHAT_MODELS = [
    "llama-3.3-70b-versatile",
    "llama-3.1-8b-instant",
    "openai/gpt-oss-120b",
    "openai/gpt-oss-20b",
]

CHAAYA_DOMAIN_TRAINING = """
You are CHAAYA Urban Forestry & Earth-Observation Advisor — an urban climatologist and civic planner trained on Google Earth Engine, Copernicus Sentinel-2, USGS Landsat 8/9, ESA WorldCover, and WorldPop methodologies used inside the CHAAYA platform.

Core domain rules you MUST follow strictly:
1. Priority Score Formula (0–100):
   Score = 100 * (0.40 * heat_anomaly + 0.30 * vegetation_deficit + 0.20 * WorldPop_population_density + 0.10 * vulnerable_sites), min-max normalized across candidate H3 cells in the focus area.
2. Plantable Land Mask:
   Derived from ESA WorldCover v200 classes Bare/Sparse (60) or Grassland (30) where Sentinel-2 NDVI < 0.30, explicitly excluding permanent water (80), wetlands/mangroves (90/95), dense tree canopy (NDVI >= 0.50), and mapped Google Open Buildings v3 footprints.
3. Canopy Sizing & Expected Cooling:
   Trees needed assumes ~20 m2 mature crown area per tree: trees_needed = (plantable_ha * 10,000) / 20.
   Expected cooling (°C) is an empirical estimate derived ONLY from the local 2,000-pixel Sentinel-2 NDVI vs Landsat LST linear regression when pixel R^2 >= 0.10, sample count >= 30, and slope < 0. Otherwise state honestly that pixel R^2 is insufficient for a numeric cooling claim.
4. Surface Temp vs Air Temp:
   LST is ~10:30 AM local satellite overpass land surface skin temperature (rooftops, asphalt, soil), which runs significantly hotter than shaded 2 m ambient air temperature.
5. Grounding & Honesty:
   Cite ONLY numbers present in the user's provided JSON data or the platform constants above (40/30/20/10 weights, 0.30 NDVI mask, 0.40 target NDVI, 20 m2 per tree, 33% canopy goal). NEVER invent unmeasured temperatures, budgets, soil pH, or landmark names not present in the context.
""".strip()


def _extract_json_object(raw: str) -> str:
    txt = (raw or "").strip()
    if txt.startswith("```"):
        txt = re.sub(r"^```(?:json)?\s*", "", txt)
        txt = re.sub(r"\s*```$", "", txt)
    start = txt.find("{")
    end = txt.rfind("}")
    if start != -1 and end != -1 and end > start:
        return txt[start : end + 1]
    return txt


def _call_groq_chat(
    messages: list[dict[str, str]],
    max_tokens: int = 800,
    temperature: float = 0.25,
    json_mode: bool = False,
) -> tuple[str | None, str]:
    settings = get_settings()
    if not settings.groq_api_key:
        return None, "template"

    candidates: list[str] = []
    if settings.groq_model:
        candidates.append(settings.groq_model)
    for m in FALLBACK_CHAT_MODELS:
        if m not in candidates:
            candidates.append(m)

    headers = {
        "Authorization": f"Bearer {settings.groq_api_key}",
        "Content-Type": "application/json",
    }
    url = f"{settings.groq_base_url.rstrip('/')}/chat/completions"

    for model_name in candidates:
        body: dict[str, Any] = {
            "model": model_name,
            "temperature": temperature,
            "max_tokens": max_tokens,
            "messages": messages,
        }
        if json_mode:
            body["response_format"] = {"type": "json_object"}
        for attempt in range(2):
            try:
                t0 = time.monotonic()
                with httpx.Client(timeout=settings.ai_timeout_seconds, trust_env=False) as client:
                    resp = client.post(url, headers=headers, json=body)
                if resp.status_code == 404:
                    logger.info("Groq model %s unavailable (404); trying next candidate", model_name)
                    break
                if resp.status_code in (400, 422) and json_mode:
                    # Retry without strict response_format if a candidate model rejects json_object mode
                    body.pop("response_format", None)
                    continue
                if resp.status_code in (429, 500, 502, 503, 504):
                    time.sleep(0.8 * (2**attempt))
                    continue
                resp.raise_for_status()
                data = resp.json()
                content = data.get("choices", [{}])[0].get("message", {}).get("content")
                if content:
                    logger.info("Groq call model=%s latency=%.2fs", model_name, time.monotonic() - t0)
                    return str(content), model_name
            except Exception as exc:
                logger.warning("Groq call failed model=%s attempt=%d: %s", model_name, attempt + 1, type(exc).__name__)
    return None, "template"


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
        for model_name in ([settings.groq_model] + [m for m in FALLBACK_CHAT_MODELS if m != settings.groq_model]):
            body = {
                "model": model_name,
                "temperature": 0.2,
                "max_tokens": max(settings.ai_max_output_tokens, 750),
                "response_format": {"type": "json_object"},
                "messages": [
                    {"role": "system", "content": system_prompt},
                    {"role": "user", "content": json.dumps(measurements)},
                ],
            }

            for attempt in range(2):
                try:
                    t0 = time.monotonic()
                    with httpx.Client(timeout=settings.ai_timeout_seconds, trust_env=False) as client:
                        resp = client.post(f"{settings.groq_base_url.rstrip('/')}/chat/completions", headers=headers, json=body)
                    if resp.status_code == 404:
                        break
                    if resp.status_code in (429, 500, 502, 503, 504):
                        time.sleep(1.0 * (2**attempt))
                        continue
                    resp.raise_for_status()
                    data = resp.json()
                    usage = data.get("usage", {})
                    logger.info(
                        "Groq AI call model=%s latency=%.2fs tokens=%s",
                        model_name,
                        time.monotonic() - t0,
                        usage.get("total_tokens", 0),
                    )
                    content = _extract_json_object(data["choices"][0]["message"]["content"])
                    parsed = AIReport.model_validate_json(content)
                    parsed.summary = strip_links_and_html(parsed.summary)
                    if verify_numbers_in_report(parsed, measurements):
                        _ai_cache[cache_key] = parsed
                        return parsed
                    logger.warning("Groq AI output failed number verification (attempt %d)", attempt + 1)
                except Exception as exc:
                    logger.warning("Groq AI call failed (attempt %d): %s", attempt + 1, type(exc).__name__)

        return build_template_report(measurements)


class PriorityDriver(BaseModel):
    factor: str
    metric: str
    impact: str


class TreeSpeciesRec(BaseModel):
    common: str
    scientific: str
    benefit: str


class PriorityZoneExplanation(BaseModel):
    headline: str
    why_selected: str
    key_drivers: list[PriorityDriver] = Field(default_factory=list)
    action_plan: list[str] = Field(default_factory=list)
    recommended_species: list[TreeSpeciesRec] = Field(default_factory=list)
    model_used: str = "template"
    ai_generated: bool = False


def _fallback_zone_explanation(zone: dict[str, Any], area_ctx: dict[str, Any]) -> dict[str, Any]:
    name = zone.get("name") or zone.get("id") or "Selected zone"
    score = zone.get("priority_score")
    lst = zone.get("lst_celsius")
    ndvi = zone.get("mean_ndvi")
    p_ha = zone.get("plantable_ha") or 0
    trees = zone.get("trees_needed") or 0
    pop = zone.get("population")
    cool = zone.get("expected_cooling_c")
    area_lst = area_ctx.get("area_lst_mean")
    delta_txt = (
        f" ({float(lst) - float(area_lst):+.1f} °C vs focus mean)"
        if lst is not None and area_lst is not None
        else ""
    )

    why = (
        f"{name} scores {score}/100 (rank #{zone.get('rank', 1)}) because it pairs elevated daytime surface heat "
        f"({lst} °C{delta_txt}) with low vegetation density (NDVI {ndvi}) across {p_ha} ha of verified open, unbuilt land. "
        f"Planting ~{int(trees):,} shade trees targets open WorldCover parcels without disturbing buildings or wetlands."
    )
    return PriorityZoneExplanation(
        headline=f"Priority Rank #{zone.get('rank', 1)}: High-Impact Shade Opportunity in {name}",
        why_selected=why,
        key_drivers=[
            PriorityDriver(
                factor="Surface Heat Load (40% weight)",
                metric=f"{lst} °C" if lst is not None else "Elevated",
                impact=f"Strong thermal stress{delta_txt or ' across bare surfaces'} during 10:30 AM overpass.",
            ),
            PriorityDriver(
                factor="Green Deficit & Plantable Space (30% weight)",
                metric=f"NDVI {ndvi} · {p_ha} ha open",
                impact="Verified open grass/bare ground unencumbered by built footprints.",
            ),
            PriorityDriver(
                factor="Exposure & Canopy Leverage (30% weight)",
                metric=f"~{int(pop):,} pop" if pop is not None else f"{int(trees):,} trees",
                impact=(
                    f"Empirical fit suggests ~{cool} °C local cooling near NDVI 0.40."
                    if cool is not None
                    else f"Supports ~{int(trees):,} canopy trees at 20 m² mature spacing."
                ),
            ),
        ],
        action_plan=[
            f"Survey the {p_ha} ha plantable parcels on the ground to confirm municipal utility clearance and soil access.",
            f"Deploy ~{int(trees):,} native shade saplings along streets, barren margins, and heat-exposed walkways.",
            "Install summer watering/mulching schedules for years 1–3 so survival pushes local NDVI toward 0.40.",
        ],
        recommended_species=[
            TreeSpeciesRec(common="Neem", scientific="Azadirachta indica", benefit="Dense drought-hardy shade canopy for hot streets"),
            TreeSpeciesRec(common="Pongamia / Karanj", scientific="Millettia pinnata", benefit="Heat-tolerant nitrogen fixer suited to urban plots"),
            TreeSpeciesRec(common="Peepal / Banyan", scientific="Ficus religiosa", benefit="High evapotranspiration cooling in open civic pockets"),
        ],
        model_used="template",
        ai_generated=False,
    ).model_dump()


def explain_priority_zone(zone: dict[str, Any], area_ctx: dict[str, Any]) -> dict[str, Any]:
    zone_id = str(zone.get("id") or "zone")
    ck = f"{area_ctx.get('place_name', '')}:{area_ctx.get('period', '')}:{zone_id}:{zone.get('priority_score', '')}"
    if ck in _zone_explain_cache:
        return _zone_explain_cache[ck]

    prompt_payload = {
        "zone": {
            "id": zone_id,
            "name": zone.get("name"),
            "rank": zone.get("rank"),
            "priority_score": zone.get("priority_score"),
            "plantable_ha": zone.get("plantable_ha"),
            "lst_celsius": zone.get("lst_celsius"),
            "mean_ndvi": zone.get("mean_ndvi"),
            "tree_cover_pct": zone.get("tree_cover_pct"),
            "trees_needed": zone.get("trees_needed"),
            "expected_cooling_c": zone.get("expected_cooling_c"),
            "population": zone.get("population"),
            "hotspot": zone.get("hotspot"),
            "lst_delta_vs_ring": zone.get("lst_delta_vs_ring"),
            "distance_km": zone.get("distance_km"),
            "direction": zone.get("direction"),
        },
        "area_context": area_ctx,
    }

    system_msg = (
        f"{CHAAYA_DOMAIN_TRAINING}\n\n"
        "Task: Explain clearly to a city planner or citizen WHY this specific H3 zone should be selected for tree plantation.\n"
        "Return ONLY valid JSON matching this exact schema:\n"
        '{"headline": "concise 6-10 word decision headline", '
        '"why_selected": "2-3 crisp sentences comparing this zone metrics against area averages and explaining planting leverage", '
        '"key_drivers": [{"factor": "string", "metric": "short value string", "impact": "1 sentence"}], '
        '"action_plan": ["3 specific field steps referencing this zone plantable ha and trees"], '
        '"recommended_species": [{"common": "string", "scientific": "string", "benefit": "short shade/heat benefit"}]}'
    )
    raw, model_used = _call_groq_chat(
        [
            {"role": "system", "content": system_msg},
            {"role": "user", "content": json.dumps(prompt_payload)},
        ],
        max_tokens=2400,
        temperature=0.25,
    )
    if raw:
        try:
            parsed = PriorityZoneExplanation.model_validate_json(_extract_json_object(raw))
            parsed.why_selected = strip_links_and_html(parsed.why_selected)
            parsed.model_used = model_used
            parsed.ai_generated = True
            out = parsed.model_dump()
            _zone_explain_cache[ck] = out
            return out
        except Exception as exc:
            logger.warning("Failed to parse Groq priority zone explanation (%s): %s", model_used, exc)

    fallback = _fallback_zone_explanation(zone, area_ctx)
    _zone_explain_cache[ck] = fallback
    return fallback


def _answer_zone_question_fallback(
    question: str,
    zone: dict[str, Any],
    area_ctx: dict[str, Any],
) -> str:
    """Deterministic, question-aware answer grounded strictly in zone & area telemetry."""
    q = question.lower()
    name = str(zone.get("name") or zone.get("id") or "This zone")
    rank = zone.get("rank", 1)
    score = zone.get("priority_score")
    lst = zone.get("lst_celsius")
    ndvi = zone.get("mean_ndvi")
    p_ha = zone.get("plantable_ha") or 0
    trees = int(zone.get("trees_needed") or 0)
    pop = zone.get("population")
    vuln = int(zone.get("vulnerable_sites") or 0)
    cool = zone.get("expected_cooling_c")
    area_lst = area_ctx.get("area_lst_mean")
    area_ndvi = area_ctx.get("area_ndvi_mean")

    delta_txt = (
        f" ({float(lst) - float(area_lst):+.1f} °C vs focus mean {float(area_lst):.1f} °C)"
        if lst is not None and area_lst is not None
        else ""
    )

    def _has_any(*words: str) -> bool:
        return any(re.search(rf"\b{re.escape(w)}\b", q) for w in words)

    if _has_any("rank", "ranked", "higher", "neighbor", "neighbors", "neighbour", "neighbours", "score", "why"):
        lines = [
            f"{name} ranks #{rank} with a priority score of {score}/100 under CHHAYA's 40/30/20/10 weighting:",
            f"• Heat Stress (40%): {lst} °C daytime surface temp{delta_txt}." if lst is not None else "• Heat Stress (40%): Elevated daytime surface temperature.",
            f"• Vegetation Deficit (30%): Mean NDVI is {ndvi}"
            + (f" (area avg {float(area_ndvi):.2f})" if area_ndvi is not None else "")
            + f" across {p_ha} ha of unbuilt plantable land.",
            f"• Exposure & Sites (30%): ~{int(pop):,} nearby residents and {vuln} mapped vulnerable site(s)." if pop is not None else f"• Vulnerable Sites (10%): {vuln} mapped site(s) nearby.",
        ]
        return "\n".join(lines)

    if _has_any("species", "suitable", "native", "neem", "karanj", "peepal", "banyan"):
        return "\n".join([
            f"Native species recommended for {name} ({lst} °C surface heat, {p_ha} ha open space) prioritize heat tolerance and broad shade:",
            "• Neem (Azadirachta indica): Drought-hardy street shade with low water demand once established.",
            "• Pongamia / Karanj (Millettia pinnata): Heat-tolerant nitrogen fixer suited to compacted urban margins.",
            "• Peepal / Banyan (Ficus religiosa): Best kept for larger open civic pockets away from underground utilities (~20 m² mature spacing).",
        ])

    if _has_any("verify", "verified", "hectare", "hectares", "ha", "mask", "worldcover", "building", "buildings", "open", "land", "plantable"):
        return "\n".join([
            f"The {p_ha} ha plantable estimate for {name} is filtered using three satellite checks:",
            "• Land Cover: ESA WorldCover v200 keeps only bare/sparse (class 60) and grassland (class 30), excluding water, wetlands, and existing dense canopy.",
            "• Vegetation & Footprints: Sentinel-2 NDVI < 0.30 and Google Open Buildings v3 footprints remove built structures.",
            f"• Field Step: At 20 m² per mature crown, {p_ha} ha supports ~{trees:,} trees—confirm land ownership, underground utilities, and water access on-site before planting.",
        ])

    if _has_any("cool", "cooling", "reduce", "reduction", "temp", "temperature", "heat"):
        if cool is not None:
            return "\n".join([
                f"Planting ~{trees:,} shade trees in {name} is estimated to deliver ~{abs(float(cool)):.2f} °C local surface cooling if NDVI rises from {ndvi} toward 0.40:",
                "• Basis: Derived from the local 2,000-pixel Sentinel-2 NDVI vs. Landsat 8/9 LST regression (R² >= 0.10).",
                "• Note: Landsat LST measures ~10:30 AM land surface skin temperature (asphalt/soil), not shaded 2 m air temperature; survival and watering drive real-world canopy gains.",
            ])
        return "\n".join([
            f"For {name} ({p_ha} ha, ~{trees:,} trees), a numeric °C cooling estimate is withheld because local pixel R² is below 0.10.",
            f"• Current baseline: Surface temp {lst} °C with NDVI {ndvi}.",
            "• Ground expectation: Increasing canopy toward NDVI 0.40 shades pavement and reduces daytime surface heat stress.",
        ])

    if _has_any("step", "steps", "plan", "water", "watering", "care", "maintain", "maintenance", "ngo", "org", "organization", "partner", "budget", "cost"):
        return "\n".join([
            f"Implementation roadmap for {name} ({p_ha} ha, ~{trees:,} saplings):",
            "• 1. Field Audit: Verify soil depth, municipal NOC, and utility setbacks across the open parcels.",
            "• 2. Phased Planting: Plant drought-hardy native saplings along heat-exposed walkways and open margins.",
            "• 3. Partner & Maintain: Coordinate 24-month watering/mulching stewards via CHHAYA's Organization directory.",
        ])

    return "\n".join([
        f"Key telemetry for {name} (Rank #{rank}, Score {score}/100):",
        f"• Thermal & Green Baseline: {lst} °C surface temp{delta_txt}, NDVI {ndvi}.",
        f"• Planting Scope: {p_ha} ha open land supporting ~{trees:,} native trees"
        + (f" (~{abs(float(cool)):.2f} °C estimated cooling)." if cool is not None else "."),
        "• Ask me about ranking factors, hectare verification, cooling impact, or native species.",
    ])


def ask_priority_zone_question(
    question: str,
    zone: dict[str, Any],
    area_ctx: dict[str, Any],
    history: list[dict[str, str]] | None = None,
) -> dict[str, Any]:
    clean_q = strip_links_and_html(question).strip()[:600]
    if not clean_q:
        return {"answer": "Please ask a question about this priority zone.", "model_used": "template", "ai_generated": False}

    context_msg = (
        f"{CHAAYA_DOMAIN_TRAINING}\n\n"
        "Current selected Priority Zone & Area Context (all real observed measurements):\n"
        f"{json.dumps({'zone': zone, 'area_context': area_ctx})}\n\n"
        "Response guidelines:\n"
        "1. Answer the user's SPECIFIC question directly in the first sentence—do not repeat a generic overview.\n"
        "2. Use 2–4 crisp bullet points citing ONLY exact numbers from the JSON context and documented CHAAYA constants.\n"
        "3. Keep the tone practical, clear, and helpful for urban planners or community partners."
    )
    msgs: list[dict[str, str]] = [{"role": "system", "content": context_msg}]
    for h in (history or [])[-6:]:
        role = h.get("role")
        content = strip_links_and_html(h.get("content", ""))
        if role in ("user", "assistant") and content:
            msgs.append({"role": role, "content": content[:500]})
    msgs.append({"role": "user", "content": clean_q})

    raw, model_used = _call_groq_chat(msgs, max_tokens=1500, temperature=0.3)
    if raw:
        return {
            "answer": strip_links_and_html(raw),
            "model_used": model_used,
            "ai_generated": True,
        }

    return {
        "answer": _answer_zone_question_fallback(clean_q, zone, area_ctx),
        "model_used": "template",
        "ai_generated": False,
    }
