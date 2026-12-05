import { useEffect, useMemo, useState } from 'react'
import { CheckCircle2, Droplets, ExternalLink, IndianRupee, Leaf, ShieldCheck, Trees } from 'lucide-react'
import { fetchTreeRecommendations, type TreeRecommendationResponse } from '../services/chhayaApi'
import type { RadiusKm } from '../data/exploreData'

interface TreeRecommendationSectionProps {
  lat: number
  lng: number
  radiusKm: RadiusKm
  period: string
  placeName: string
  selectedZone: Record<string, unknown> | null
}

function formatInr(amount: number): string {
  return `₹${Math.round(amount).toLocaleString('en-IN')}`
}

export function TreeRecommendationSection({
  lat,
  lng,
  radiusKm,
  period,
  placeName,
  selectedZone,
}: TreeRecommendationSectionProps) {
  const [data, setData] = useState<TreeRecommendationResponse | null>(null)
  const [loading, setLoading] = useState(true)

  // Interactive cost estimator controls
  const [plantCountInput, setPlantCountInput] = useState<string>('')
  const [selectedSpeciesFilter, setSelectedSpeciesFilter] = useState<string>('mix')
  const [includeTreeGuards, setIncludeTreeGuards] = useState<boolean>(true)
  const [includeMaintenance, setIncludeMaintenance] = useState<boolean>(true)

  useEffect(() => {
    const ctrl = new AbortController()
    setLoading(true)
    fetchTreeRecommendations(
      {
        lat,
        lng,
        radiusKm,
        period,
        name: placeName,
        zone: selectedZone,
      },
      ctrl.signal,
    )
      .then((res) => {
        if (!ctrl.signal.aborted) {
          setData(res)
          if (res) {
            setPlantCountInput(String(res.cost_summary.total_saplings || res.total_trees_capacity || 100))
          }
          setSelectedSpeciesFilter('mix')
          setLoading(false)
        }
      })
      .catch(() => {
        if (!ctrl.signal.aborted) setLoading(false)
      })
    return () => ctrl.abort()
  }, [lat, lng, radiusKm, period, placeName, selectedZone])

  const effectivePlantCount = useMemo(() => {
    const parsed = Math.round(Number(plantCountInput))
    if (Number.isFinite(parsed) && parsed > 0) return parsed
    return data?.cost_summary.total_saplings || data?.total_trees_capacity || 0
  }, [plantCountInput, data])

  const costBreakdown = useMemo(() => {
    if (!data || data.recommendations.length === 0) return null
    const recs = data.recommendations
    const guardAdjustment = includeTreeGuards ? 0 : -120

    const perSpecies = recs.map((sp) => {
      const unitPlant = Math.max(120, sp.unit_planting_cost_inr + guardAdjustment)
      const unitMaint = includeMaintenance ? sp.unit_maintenance_3yr_inr : 0
      let count = 0
      if (selectedSpeciesFilter === 'mix') {
        count = Math.round(effectivePlantCount * (sp.planting_share_pct / 100))
      } else if (selectedSpeciesFilter === sp.scientific_name) {
        count = effectivePlantCount
      }
      const plantCost = count * unitPlant
      const maintCost = count * unitMaint
      return {
        scientific_name: sp.scientific_name,
        count,
        unitPlant,
        unitMaint,
        plantCost,
        maintCost,
        totalCost: plantCost + maintCost,
      }
    })

    const totalPlanting = perSpecies.reduce((acc, s) => acc + s.plantCost, 0)
    const totalMaint = perSpecies.reduce((acc, s) => acc + s.maintCost, 0)
    const totalBudget = totalPlanting + totalMaint
    const totalCount = perSpecies.reduce((acc, s) => acc + s.count, 0) || effectivePlantCount
    const avgPerTree = totalCount > 0 ? Math.round(totalBudget / totalCount) : 0

    return {
      bySpecies: Object.fromEntries(perSpecies.map((s) => [s.scientific_name, s])),
      totalCount,
      totalPlanting,
      totalMaint,
      totalBudget,
      avgPerTree,
    }
  }, [data, effectivePlantCount, selectedSpeciesFilter, includeTreeGuards, includeMaintenance])

  return (
    <section className="explore-panel space-y-5 p-5 lg:p-6" aria-labelledby="tree-rec-heading">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="inline-flex items-center gap-1.5 rounded-full bg-[var(--accent)]/12 px-2.5 py-0.5 text-[11px] font-semibold text-[var(--accent)]">
            <Trees size={12} />
            <span>Biodiversity &amp; Cost Estimation</span>
          </div>
          <h2 id="tree-rec-heading" className="font-display mt-1.5 text-xl font-semibold text-[var(--ink)]">
            Tree Recommendation &amp; Cost Estimation System
          </h2>
          <p className="mt-0.5 text-[12px] text-[var(--ink-2)]">
            Native, non-invasive shade species matched to local heat, moisture, and plot constraints, verified against the{' '}
            <strong>GBIF Occurrence API</strong> with indicative plantation &amp; 3-year care cost estimates.
          </p>
        </div>

        {data && (
          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded-full border border-[var(--line)] bg-[var(--surface-2)] px-2.5 py-1 text-[11px] font-medium text-[var(--ink)]">
              {data.biogeographic_zone}
            </span>
            <span className="inline-flex items-center gap-1 rounded-full border border-[var(--accent)]/35 bg-[var(--accent)]/10 px-2.5 py-1 text-[10.5px] font-semibold text-[var(--accent)]">
              <ShieldCheck size={12} />
              <span>{data.gbif_api_status === 'verified_live' ? 'GBIF Live Verified' : 'Regional Reference'}</span>
            </span>
          </div>
        )}
      </div>

      {loading ? (
        <div className="grid gap-3 md:grid-cols-2">
          <div className="h-36 animate-pulse rounded-[16px] bg-[var(--line)]/35" />
          <div className="h-36 animate-pulse rounded-[16px] bg-[var(--line)]/35" />
        </div>
      ) : data && data.recommendations.length > 0 ? (
        <>
          {/* Interactive Plantation Cost Estimator */}
          {costBreakdown && (
            <div className="glass-panel space-y-3.5 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-[13px] font-semibold text-[var(--ink)]">
                  <IndianRupee size={14} className="text-[var(--accent)]" />
                  <span>Plantation Cost Estimator (by Plant Count &amp; Tree Type)</span>
                </div>
                <span className="text-[11px] text-[var(--ink-2)]">
                  Area capacity: ~{data.total_trees_capacity.toLocaleString()} trees ({data.plantable_ha} ha)
                </span>
              </div>

              {/* Estimator Controls */}
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <div>
                  <label className="mb-1 block text-[11px] font-medium text-[var(--ink-2)]">Number of Plants</label>
                  <input
                    type="number"
                    min={1}
                    max={1000000}
                    value={plantCountInput}
                    onChange={(e) => setPlantCountInput(e.target.value)}
                    aria-label="Number of plants to estimate cost"
                    className="inset-field h-9 w-full rounded-[10px] px-3 text-[12.5px] font-semibold tabular-nums text-[var(--ink)] outline-none"
                  />
                </div>

                <div>
                  <label className="mb-1 block text-[11px] font-medium text-[var(--ink-2)]">Tree Type / Mix</label>
                  <select
                    value={selectedSpeciesFilter}
                    onChange={(e) => setSelectedSpeciesFilter(e.target.value)}
                    aria-label="Select tree type or biodiverse mix"
                    className="inset-field h-9 w-full rounded-[10px] px-2.5 text-[12px] text-[var(--ink)] outline-none"
                  >
                    <option value="mix">Recommended Native Mix (All 4)</option>
                    {data.recommendations.map((sp) => (
                      <option key={sp.scientific_name} value={sp.scientific_name}>
                        {sp.common_name} only ({formatInr(sp.unit_planting_cost_inr)}/plant)
                      </option>
                    ))}
                  </select>
                </div>

                <label className="inset-field flex cursor-pointer items-center gap-2 rounded-[10px] px-3 py-2 text-[12px] text-[var(--ink)]">
                  <input
                    type="checkbox"
                    checked={includeTreeGuards}
                    onChange={(e) => setIncludeTreeGuards(e.target.checked)}
                    className="accent-[var(--accent)]"
                  />
                  <span>Include Tree Guards (+₹120/tree)</span>
                </label>

                <label className="inset-field flex cursor-pointer items-center gap-2 rounded-[10px] px-3 py-2 text-[12px] text-[var(--ink)]">
                  <input
                    type="checkbox"
                    checked={includeMaintenance}
                    onChange={(e) => setIncludeMaintenance(e.target.checked)}
                    className="accent-[var(--accent)]"
                  />
                  <span>Include 3-Yr Watering &amp; Care</span>
                </label>
              </div>

              {/* Cost Summary KPIs */}
              <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
                <div className="neu-card rounded-[14px] p-3">
                  <div className="text-[10.5px] font-semibold uppercase text-[var(--ink-2)]">Plants Selected</div>
                  <div className="mt-0.5 text-lg font-bold tabular-nums text-[var(--ink)]">
                    {costBreakdown.totalCount.toLocaleString()}
                  </div>
                </div>
                <div className="neu-card rounded-[14px] p-3">
                  <div className="text-[10.5px] font-semibold uppercase text-[var(--ink-2)]">Sapling, Pit &amp; Guard</div>
                  <div className="mt-0.5 text-lg font-bold tabular-nums text-[var(--ink)]">
                    {formatInr(costBreakdown.totalPlanting)}
                  </div>
                </div>
                <div className="neu-card rounded-[14px] p-3">
                  <div className="text-[10.5px] font-semibold uppercase text-[var(--ink-2)]">3-Year Care &amp; Watering</div>
                  <div className="mt-0.5 text-lg font-bold tabular-nums text-[var(--ink)]">
                    {formatInr(costBreakdown.totalMaint)}
                  </div>
                </div>
                <div className="neu-card rounded-[14px] p-3">
                  <div className="text-[10.5px] font-semibold uppercase text-[var(--ink-2)]">
                    Total Estimate ({formatInr(costBreakdown.avgPerTree)}/tree)
                  </div>
                  <div className="mt-0.5 text-lg font-bold tabular-nums text-[var(--accent)]">
                    {formatInr(costBreakdown.totalBudget)}
                  </div>
                </div>
              </div>

              <p className="text-[10.5px] text-[var(--ink-2)]">{data.cost_summary.cost_basis}</p>
            </div>
          )}

          {/* Species Cards */}
          <div className="grid gap-4 md:grid-cols-2">
            {data.recommendations.map((sp) => {
              const est = costBreakdown?.bySpecies[sp.scientific_name]
              const dimmed = selectedSpeciesFilter !== 'mix' && selectedSpeciesFilter !== sp.scientific_name
              return (
                <article
                  key={sp.scientific_name}
                  className={`neu-card flex flex-col justify-between gap-3 rounded-[18px] p-4 transition-opacity ${
                    dimmed ? 'opacity-50' : ''
                  }`}
                >
                  <div className="space-y-2.5">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <div className="flex items-center gap-2">
                          <h3 className="text-[15.5px] font-bold text-[var(--ink)]">{sp.common_name}</h3>
                          <span className="rounded-full bg-[var(--accent)]/12 px-2 py-0.5 text-[10.5px] font-bold tabular-nums text-[var(--accent)]">
                            {sp.suitability_score}/100 fit
                          </span>
                        </div>
                        <div className="text-[11.5px] italic text-[var(--ink-2)]">
                          {sp.scientific_name} · <span className="not-italic">Family {sp.family}</span>
                        </div>
                      </div>

                      {est && (
                        <div className="inset-field rounded-[10px] px-2.5 py-1 text-right text-[11px] tabular-nums">
                          <div className="font-bold text-[var(--ink)]">
                            {est.count.toLocaleString()} plants · {formatInr(est.totalCost)}
                          </div>
                          <div className="text-[10px] text-[var(--ink-2)]">
                            {formatInr(est.unitPlant)} plant + {formatInr(est.unitMaint)} care/tree
                          </div>
                        </div>
                      )}
                    </div>

                    <div className="rounded-[12px] bg-[var(--surface-2)] p-3 text-[12px] leading-relaxed">
                      <div className="mb-0.5 text-[10.5px] font-semibold uppercase tracking-[0.06em] text-[var(--accent)]">
                        Why required for {data.location}
                      </div>
                      <p className="text-[var(--ink)]">{sp.why_required}</p>
                    </div>

                    <div className="inset-field rounded-[12px] p-3 text-[12px] leading-relaxed">
                      <div className="mb-0.5 flex items-center gap-1 text-[10.5px] font-semibold uppercase tracking-[0.06em] text-[var(--ink-2)]">
                        <Leaf size={11} className="text-[var(--accent)]" />
                        <span>Why beneficial here</span>
                      </div>
                      <p className="text-[var(--ink-2)]">{sp.why_beneficial}</p>
                    </div>

                    <div className="grid gap-2 text-[11px] sm:grid-cols-2">
                      <div className="inset-field rounded-[10px] p-2">
                        <span className="block font-semibold text-[var(--ink)]">Drought &amp; Water</span>
                        <span className="text-[var(--ink-2)]">
                          <Droplets size={10} className="mr-1 inline text-[var(--accent)]" />
                          {sp.drought_tolerance} · {sp.water_need}
                        </span>
                      </div>
                      <div className="inset-field rounded-[10px] p-2">
                        <span className="block font-semibold text-[var(--ink)]">Root &amp; Canopy</span>
                        <span className="text-[var(--ink-2)]">
                          {sp.root_suitability} (~{sp.mature_canopy_m2} m² crown)
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* Verified source footer */}
                  <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--line)]/60 pt-2 text-[10.5px] text-[var(--ink-2)]">
                    <span>{sp.reference_source}</span>
                    {sp.gbif_url && (
                      <a
                        href={sp.gbif_url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 font-semibold text-[var(--accent)] hover:underline"
                      >
                        <CheckCircle2 size={11} />
                        <span>
                          GBIF #{sp.gbif_taxon_key}
                          {sp.local_occurrences_50km != null ? ` (${sp.local_occurrences_50km} nearby)` : ''}
                        </span>
                        <ExternalLink size={10} />
                      </a>
                    )}
                  </div>
                </article>
              )
            })}
          </div>

          <div className="text-[11px] text-[var(--ink-2)]">
            <strong className="text-[var(--ink)]">Verified Sources:</strong> {data.data_sources.join(' · ')}
          </div>
        </>
      ) : (
        <div className="inset-field rounded-[14px] p-4 text-[12px] text-[var(--ink-2)]">
          Tree species recommendations unavailable for this area right now.
        </div>
      )}
    </section>
  )
}
