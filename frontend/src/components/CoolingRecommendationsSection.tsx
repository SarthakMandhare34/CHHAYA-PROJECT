import { useEffect, useState } from 'react'
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  Compass,
  Droplets,
  Flame,
  Info,
  Layers,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  Trees,
  Wrench,
} from 'lucide-react'
import {
  fetchCoolingRecommendations,
  type CoolingIntervention,
  type CoolingRecommendationResponse,
} from '../services/chhayaApi'
import type { RadiusKm } from '../data/exploreData'

interface CoolingRecommendationsSectionProps {
  lat: number
  lng: number
  radiusKm: RadiusKm
  period: string
  placeName: string
  selectedZone: Record<string, unknown> | null
}

function priorityBadgeClass(priority: CoolingIntervention['priority']) {
  if (priority === 'High') {
    return 'border-[var(--heat)]/35 bg-[var(--heat)]/12 text-[var(--heat)]'
  }
  if (priority === 'Medium') {
    return 'border-[var(--accent)]/35 bg-[var(--accent)]/12 text-[var(--accent)]'
  }
  return 'border-[var(--line)] bg-[var(--surface-2)] text-[var(--ink-2)]'
}

function formatNum(val: number | null | undefined, digits = 2, suffix = ''): string {
  if (val === null || val === undefined || Number.isNaN(val)) return 'Unverified'
  return `${Number(val).toFixed(digits)}${suffix}`
}

export function CoolingRecommendationsSection({
  lat,
  lng,
  radiusKm,
  period,
  placeName,
  selectedZone,
}: CoolingRecommendationsSectionProps) {
  const [scopeMode, setScopeMode] = useState<'zone' | 'neighborhood'>(selectedZone ? 'zone' : 'neighborhood')
  const [data, setData] = useState<CoolingRecommendationResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [refreshTick, setRefreshTick] = useState(0)
  const [showTelemetry, setShowTelemetry] = useState(false)

  useEffect(() => {
    if (!selectedZone && scopeMode === 'zone') {
      setScopeMode('neighborhood')
    }
  }, [selectedZone, scopeMode])

  useEffect(() => {
    const ctrl = new AbortController()
    setLoading(true)
    setError(null)

    const zonePayload = scopeMode === 'zone' && selectedZone ? selectedZone : null
    fetchCoolingRecommendations(
      {
        lat,
        lng,
        radiusKm,
        period,
        name: placeName,
        zone: zonePayload,
      },
      ctrl.signal,
    )
      .then((res) => {
        if (ctrl.signal.aborted) return
        if (!res) {
          setError('Unable to load cooling recommendations right now.')
          setLoading(false)
          return
        }
        setData(res)
        setLoading(false)
      })
      .catch((err) => {
        if ((err as Error).name === 'AbortError') return
        setError('Unable to connect to the cooling recommendation service.')
        setLoading(false)
      })

    return () => ctrl.abort()
  }, [lat, lng, radiusKm, period, placeName, selectedZone, scopeMode, refreshTick])

  const inputs = data?.measured_inputs

  return (
    <section
      id="ai-cooling-recommendations"
      className="explore-panel space-y-5 p-5 lg:p-6"
      aria-labelledby="cooling-recs-heading"
    >
      {/* Header & Scope Controls */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="inline-flex items-center gap-1.5 rounded-full bg-[var(--accent)]/12 px-2.5 py-0.5 text-[11px] font-semibold text-[var(--accent)]">
            <Sparkles size={12} />
            <span>Alternative Urban Cooling Engine</span>
          </div>
          <h2 id="cooling-recs-heading" className="font-display mt-1.5 text-xl font-semibold text-[var(--ink)]">
            AI-Powered Cooling Recommendations
          </h2>
          <p className="mt-0.5 text-[12px] text-[var(--ink-2)]">
            Combines ground-level plantation suitability with alternative cooling solutions (cool roofs, rooftop gardens,
            green walls, shade corridors, permeable surfaces) strictly grounded in backend satellite &amp; GIS telemetry.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 print:hidden">
          {selectedZone && (
            <div className="inset-field inline-flex rounded-[12px] p-1 text-[11.5px]">
              <button
                type="button"
                onClick={() => setScopeMode('zone')}
                className={`rounded-[9px] px-2.5 py-1 font-medium transition ${
                  scopeMode === 'zone' ? 'neo-btn-accent' : 'text-[var(--ink-2)] hover:text-[var(--ink)]'
                }`}
              >
                Zone #{String(selectedZone.rank ?? 1)}
              </button>
              <button
                type="button"
                onClick={() => setScopeMode('neighborhood')}
                className={`rounded-[9px] px-2.5 py-1 font-medium transition ${
                  scopeMode === 'neighborhood' ? 'neo-btn-accent' : 'text-[var(--ink-2)] hover:text-[var(--ink)]'
                }`}
              >
                Full {radiusKm} km area
              </button>
            </div>
          )}

          {data && (
            <span
              className={`rounded-full border px-2.5 py-1 font-mono text-[10.5px] ${
                data.ai_generated
                  ? 'border-[var(--accent)]/35 bg-[var(--accent)]/10 text-[var(--accent)]'
                  : 'border-[var(--line)] bg-[var(--surface-2)] text-[var(--ink-2)]'
              }`}
              title={
                data.ai_generated
                  ? 'Recommendations interpreted by Groq LLM from backend GIS inputs'
                  : 'Deterministic backend rule-based fallback'
              }
            >
              {data.ai_generated ? `AI · ${data.model_used}` : 'Rule-Based Fallback'}
            </span>
          )}

          <button
            type="button"
            onClick={() => setRefreshTick((n) => n + 1)}
            disabled={loading}
            className="neo-btn inline-flex items-center gap-1.5 rounded-[11px] px-3 py-1.5 text-[11.5px] font-medium text-[var(--ink)] disabled:opacity-50"
          >
            <RefreshCw size={12} className={loading ? 'animate-spin' : ''} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {/* Loading skeleton */}
      {loading && (
        <div className="space-y-3 rounded-[16px] border border-[var(--line)] bg-[var(--surface-2)] p-4">
          <div className="h-4 w-2/3 animate-pulse rounded bg-[var(--line)]/60" />
          <div className="h-3.5 w-full animate-pulse rounded bg-[var(--line)]/50" />
          <div className="grid gap-3 md:grid-cols-2">
            <div className="h-36 animate-pulse rounded-[14px] bg-[var(--line)]/35" />
            <div className="h-36 animate-pulse rounded-[14px] bg-[var(--line)]/35" />
          </div>
          <p className="text-[11.5px] text-[var(--ink-2)]">
            Computing NDMI, NDWI, BSI, land-cover constraints &amp; cooling intervention rankings...
          </p>
        </div>
      )}

      {/* Error state */}
      {!loading && error && (
        <div className="inset-field flex items-center justify-between gap-3 rounded-[14px] p-4 text-[12.5px] text-[var(--heat)]">
          <div className="flex items-center gap-2">
            <AlertTriangle size={16} />
            <span>{error}</span>
          </div>
          <button
            type="button"
            onClick={() => setRefreshTick((n) => n + 1)}
            className="neo-btn rounded-[10px] px-3 py-1.5 text-[11.5px] font-medium text-[var(--ink)]"
          >
            Retry
          </button>
        </div>
      )}

      {/* Loaded content */}
      {!loading && data && inputs && (
        <>
          {/* Fallback disclosure if Groq unavailable */}
          {data.fallback_used && data.fallback_message && (
            <div className="flex items-start gap-2.5 rounded-[12px] border border-amber-500/35 bg-amber-500/10 px-3.5 py-2.5 text-[11.5px] text-[var(--ink)]">
              <Info size={15} className="mt-0.5 shrink-0 text-amber-600 dark:text-amber-400" />
              <div>
                <span className="font-semibold">AI Fallback Active: </span>
                <span className="text-[var(--ink-2)]">{data.fallback_message}</span>
              </div>
            </div>
          )}

          {/* Top Backend Scores & Verified Scientific Measurements vs AI Strategy Banner */}
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div className="neu-card rounded-[16px] p-3.5">
              <div className="flex items-center justify-between text-[10.5px] font-semibold uppercase tracking-[0.08em] text-[var(--ink-2)]">
                <span>Cooling Priority Score</span>
                <Flame size={13} className="text-[var(--heat)]" />
              </div>
              <div className="mt-1 text-2xl font-bold tabular-nums text-[var(--heat)]">
                {data.cooling_priority_score}
                <span className="text-xs font-normal text-[var(--ink-2)]"> / 100</span>
              </div>
              <div className="mt-0.5 text-[10.5px] text-[var(--ink-2)]">Backend GIS calculation</div>
            </div>

            <div className="neu-card rounded-[16px] p-3.5">
              <div className="flex items-center justify-between text-[10.5px] font-semibold uppercase tracking-[0.08em] text-[var(--ink-2)]">
                <span>Plantation Suitability</span>
                <Trees size={13} className="text-[var(--accent)]" />
              </div>
              <div className="mt-1 text-2xl font-bold tabular-nums text-[var(--accent)]">
                {data.plantation_suitability_score}
                <span className="text-xs font-normal text-[var(--ink-2)]"> / 100</span>
              </div>
              <div className="mt-0.5 text-[10.5px] text-[var(--ink-2)]">
                {inputs.open_spaces.plantable_ha.toFixed(2)} ha open unbuilt space
              </div>
            </div>

            <div className="neu-card rounded-[16px] p-3.5">
              <div className="flex items-center justify-between text-[10.5px] font-semibold uppercase tracking-[0.08em] text-[var(--ink-2)]">
                <span>Thermal &amp; Vegetation</span>
                <Layers size={13} className="text-[var(--ink-2)]" />
              </div>
              <div className="mt-1 text-sm font-bold tabular-nums text-[var(--ink)]">
                LST {formatNum(inputs.lst.mean_c, 1, ' °C')} · NDVI {formatNum(inputs.ndvi.mean, 2)}
              </div>
              <div className="mt-1 text-[10.5px] tabular-nums text-[var(--ink-2)]">
                Built-up {formatNum(inputs.land_cover.built_up_pct, 1, '%')} · Tree cover{' '}
                {formatNum(inputs.land_cover.tree_cover_pct, 1, '%')}
              </div>
            </div>

            <div className="neu-card rounded-[16px] p-3.5">
              <div className="flex items-center justify-between text-[10.5px] font-semibold uppercase tracking-[0.08em] text-[var(--ink-2)]">
                <span>Moisture &amp; Soil Proxy</span>
                <Droplets size={13} className="text-[var(--accent)]" />
              </div>
              <div className="mt-1 text-sm font-bold tabular-nums text-[var(--ink)]">
                NDMI {formatNum(inputs.ndmi.mean, 2)} · BSI {formatNum(inputs.bsi.mean, 2)}
              </div>
              <div className="mt-1 text-[10.5px] tabular-nums text-[var(--ink-2)]">
                NDWI {formatNum(inputs.ndwi.mean, 2)} ·{' '}
                {inputs.roads_and_infrastructure.available
                  ? `${inputs.roads_and_infrastructure.road_segments_count ?? 0} roads mapped`
                  : 'Roads unverified'}
              </div>
            </div>
          </div>

          {/* Overall AI / Rule Assessment + Verified vs AI Disclosure */}
          <div className="inset-field space-y-2 rounded-[14px] p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-[12px] font-semibold text-[var(--ink)]">
                <Compass size={14} className="text-[var(--accent)]" />
                <span>Overall Cooling Assessment · {data.location}</span>
              </div>
              <button
                type="button"
                onClick={() => setShowTelemetry((v) => !v)}
                className="text-[11px] font-semibold text-[var(--accent)] hover:underline"
              >
                {showTelemetry ? 'Hide full GIS telemetry' : 'View full GIS telemetry'}
              </button>
            </div>
            <p className="text-[13px] leading-relaxed text-[var(--ink)]">{data.overall_assessment}</p>
            <p className="text-[10.5px] text-[var(--ink-2)]">
              Note: Numeric indices, scores, and land-cover metrics above are verified backend satellite/GIS calculations.
              Intervention rankings and feasibility explanations below are{' '}
              {data.ai_generated ? 'AI-generated from those inputs' : 'rule-based syntheses'} and require field engineering
              validation before implementation.
            </p>
          </div>

          {/* Expandable Full GIS Input Telemetry */}
          {showTelemetry && (
            <div className="glass-panel grid gap-3 p-4 text-[11.5px] sm:grid-cols-2 lg:grid-cols-3">
              <div>
                <div className="font-semibold text-[var(--ink)]">Boundaries &amp; Satellites</div>
                <p className="mt-1 text-[var(--ink-2)]">
                  Center: {inputs.location.lat}, {inputs.location.lng} ({inputs.location.radius_km} km radius ·{' '}
                  {inputs.location.period})
                </p>
                <p className="mt-0.5 font-mono text-[10.5px] text-[var(--ink-2)]">
                  BBox: [{inputs.location.bbox_w_s_e_n.join(', ')}]
                </p>
              </div>
              <div>
                <div className="font-semibold text-[var(--ink)]">Buildings &amp; Roads</div>
                <p className="mt-1 text-[var(--ink-2)]">
                  Footprints:{' '}
                  {inputs.buildings.footprints_available
                    ? `${inputs.buildings.open_buildings_sample_count ?? 'Available'}${inputs.buildings.open_buildings_capped ? '+' : ''} sampled`
                    : 'WorldCover built-up fallback'}
                </p>
                <p className="mt-0.5 text-[var(--ink-2)]">
                  Corridors:{' '}
                  {inputs.roads_and_infrastructure.arterial_roads.length > 0
                    ? inputs.roads_and_infrastructure.arterial_roads.slice(0, 3).join(', ')
                    : inputs.roads_and_infrastructure.note}
                </p>
              </div>
              <div>
                <div className="font-semibold text-[var(--ink)]">Constraints Detected</div>
                <ul className="mt-1 list-disc space-y-0.5 pl-4 text-[var(--ink-2)]">
                  {(inputs.constraints.length > 0 ? inputs.constraints : ['No severe hard constraints flagged.']).map(
                    (c, idx) => (
                      <li key={idx}>{c}</li>
                    ),
                  )}
                </ul>
              </div>
            </div>
          )}

          {/* Ranked Intervention Cards */}
          <div className="grid gap-4 lg:grid-cols-2">
            {data.recommended_interventions.map((rec, idx) => (
              <article
                key={`${rec.name}-${idx}`}
                className="neu-card flex flex-col justify-between gap-3.5 rounded-[18px] p-4"
              >
                <div className="space-y-3">
                  {/* Card header */}
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <div className="flex flex-wrap items-center gap-1.5 text-[10.5px] font-semibold uppercase tracking-[0.07em] text-[var(--ink-2)]">
                        <span>#{idx + 1}</span>
                        <span>·</span>
                        <span>{rec.category}</span>
                      </div>
                      <h3 className="mt-0.5 text-[15.5px] font-bold text-[var(--ink)]">{rec.name}</h3>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        className={`rounded-full border px-2.5 py-0.5 text-[10.5px] font-semibold ${priorityBadgeClass(
                          rec.priority,
                        )}`}
                      >
                        {rec.priority} Priority
                      </span>
                      <span className="rounded-full border border-[var(--line)] bg-[var(--surface-2)] px-2.5 py-0.5 text-[10.5px] font-medium text-[var(--ink)]">
                        {rec.feasibility}
                      </span>
                    </div>
                  </div>

                  {/* Why recommended */}
                  <div className="rounded-[12px] bg-[var(--surface-2)] p-3 text-[12px] leading-relaxed">
                    <div className="mb-1 text-[10.5px] font-semibold uppercase tracking-[0.06em] text-[var(--accent)]">
                      Why selected
                    </div>
                    <p className="text-[var(--ink)]">{rec.reason}</p>
                    <p className="mt-1.5 text-[11px] text-[var(--ink-2)]">
                      <strong className="text-[var(--ink)]">Addresses:</strong> {rec.problem_addressed}
                    </p>
                  </div>

                  {/* Key attributes grid */}
                  <div className="grid gap-2.5 text-[11.5px] sm:grid-cols-2">
                    <div className="inset-field rounded-[11px] p-2.5">
                      <div className="flex items-center gap-1.5 font-semibold text-[var(--ink)]">
                        <Building2 size={12} className="text-[var(--accent)]" />
                        <span>Required resources</span>
                      </div>
                      <ul className="mt-1 list-disc space-y-0.5 pl-4 text-[11px] text-[var(--ink-2)]">
                        {rec.requirements.map((req, rIdx) => (
                          <li key={rIdx}>{req}</li>
                        ))}
                      </ul>
                    </div>

                    <div className="inset-field space-y-1.5 rounded-[11px] p-2.5">
                      <div className="flex items-center gap-1.5 font-semibold text-[var(--ink)]">
                        <Droplets size={12} className="text-[var(--accent)]" />
                        <span>Water &amp; Maintenance</span>
                      </div>
                      <p className="text-[11px] text-[var(--ink-2)]">
                        <strong className="text-[var(--ink)]">Water:</strong> {rec.water_requirements}
                      </p>
                      <p className="text-[11px] text-[var(--ink-2)]">
                        <strong className="text-[var(--ink)]">Care:</strong> {rec.maintenance}
                      </p>
                      <p className="text-[11px] text-[var(--ink-2)]">
                        <strong className="text-[var(--ink)]">Est. cost:</strong>{' '}
                        {rec.estimated_cost ?? 'Not estimated (local unit cost data unavailable)'}
                      </p>
                    </div>
                  </div>
                </div>

                {/* Benefits, evidence limits & validation */}
                <div className="space-y-2 border-t border-[var(--line)]/60 pt-2.5 text-[11px]">
                  <div className="text-[var(--ink)]">
                    <span className="font-semibold text-[var(--accent)]">Expected benefits: </span>
                    <span>{rec.expected_benefits}</span>
                  </div>
                  <div className="text-[var(--ink-2)]">
                    <span className="font-semibold text-[var(--ink)]">Evidence limits: </span>
                    <span>{rec.evidence_limitations}</span>
                  </div>

                  {rec.validation_required && (
                    <div className="flex items-start gap-2 rounded-[10px] border border-[var(--line)] bg-[var(--surface-2)] px-2.5 py-2">
                      <Wrench size={12} className="mt-0.5 shrink-0 text-[var(--accent)]" />
                      <div className="text-[10.5px] text-[var(--ink-2)]">
                        <span className="font-semibold text-[var(--ink)]">Field verification required: </span>
                        {rec.field_verification.length > 0
                          ? rec.field_verification.join(' · ')
                          : 'On-site engineering & utility clearance check needed.'}
                      </div>
                    </div>
                  )}
                </div>
              </article>
            ))}
          </div>

          {/* Missing Information & Prioritized Next Actions */}
          <div className="grid gap-4 md:grid-cols-2">
            <div className="glass-panel p-4">
              <div className="flex items-center gap-2 text-[12px] font-semibold text-[var(--ink)]">
                <ShieldAlert size={14} className="text-[var(--heat)]" />
                <span>Missing or Unverified Parameters</span>
              </div>
              <ul className="mt-2 space-y-1 text-[11.5px] text-[var(--ink-2)]">
                {data.missing_information.map((item, idx) => (
                  <li key={idx} className="flex items-start gap-2">
                    <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--heat)]/75" />
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            </div>

            <div className="glass-panel p-4">
              <div className="flex items-center gap-2 text-[12px] font-semibold text-[var(--ink)]">
                <CheckCircle2 size={14} className="text-[var(--accent)]" />
                <span>Recommended Next Field Actions</span>
              </div>
              <ul className="mt-2 space-y-1.5 text-[11.5px] text-[var(--ink)]">
                {data.next_actions.map((act, idx) => (
                  <li key={idx} className="flex items-start gap-2">
                    <span className="mt-0.5 inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-[var(--accent)]/15 text-[10px] font-bold text-[var(--accent)]">
                      {idx + 1}
                    </span>
                    <span>{act}</span>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </>
      )}
    </section>
  )
}
