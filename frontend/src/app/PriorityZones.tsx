import { useEffect, useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { ArrowLeft, Download, Printer, Trees } from 'lucide-react'
import { DEFAULT_RADIUS_KM, type RadiusKm } from '../data/exploreData'
import { fetchLocalPriorityZones, type LocalPriorityZonesData } from '../services/chhayaApi'

const API_BASE = (import.meta.env.VITE_API_URL as string | undefined)?.replace(/\/$/, '') || ''

export function PriorityZones() {
  const [searchParams] = useSearchParams()
  const lat = Number(searchParams.get('lat'))
  const lng = Number(searchParams.get('lng'))
  const hasCoords = Number.isFinite(lat) && Number.isFinite(lng) && searchParams.has('lat')
  const r = (Number(searchParams.get('r')) || DEFAULT_RADIUS_KM) as RadiusKm
  const period = searchParams.get('period') || 'summer'
  const placeName = searchParams.get('name') || (hasCoords ? `${lat.toFixed(4)}, ${lng.toFixed(4)}` : 'No location selected')

  const [data, setData] = useState<LocalPriorityZonesData | null>(null)
  const [loading, setLoading] = useState(false)
  const [minScore, setMinScore] = useState(0)
  const [minAreaHa, setMinAreaHa] = useState(0)
  const [sortBy, setSortBy] = useState<'priority_score' | 'trees_needed' | 'plantable_ha'>('priority_score')

  useEffect(() => {
    if (!hasCoords) return
    const ctrl = new AbortController()
    setLoading(true)
    fetchLocalPriorityZones(lat, lng, r, period, ctrl.signal)
      .then((res) => {
        if (!ctrl.signal.aborted) {
          setData(res)
          setLoading(false)
        }
      })
      .catch(() => {
        if (!ctrl.signal.aborted) setLoading(false)
      })
    return () => ctrl.abort()
  }, [hasCoords, lat, lng, r, period])

  const rows = useMemo(() => {
    const items = (data?.items ?? []) as Array<Record<string, unknown>>
    return items
      .filter((u) => Number(u.priority_score ?? 0) >= minScore && Number(u.plantable_ha ?? 0) >= minAreaHa)
      .sort((a, b) => Number(b[sortBy] ?? 0) - Number(a[sortBy] ?? 0))
  }, [data, minScore, minAreaHa, sortBy])

  const exportUrl = (fmt: 'csv' | 'geojson') =>
    `${API_BASE}/api/v1/local/priority-zones?lat=${lat.toFixed(4)}&lng=${lng.toFixed(4)}&r=${r}&period=${encodeURIComponent(period)}&format=${fmt}`

  return (
    <div className="min-h-screen bg-[var(--bg-page)] px-4 py-6 text-[var(--text-primary)] lg:px-8">
      <div className="mx-auto max-w-6xl space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <Link to={hasCoords ? `/explore?lat=${lat.toFixed(4)}&lng=${lng.toFixed(4)}&r=${r}&period=${period}` : '/explore'} className="inline-flex items-center gap-1.5 text-[12.5px] font-medium text-[var(--accent)] hover:underline">
              <ArrowLeft size={14} />
              <span>Back to Explore map</span>
            </Link>
            <h1 className="font-display mt-1 text-2xl font-semibold">Priority Plantation Zones · {placeName}</h1>
            <p className="text-xs text-[var(--text-secondary)]">
              Weights: Heat anomaly 40% · Vegetation deficit 30% · Population density 20% · Vulnerable sites 10%
            </p>
          </div>
          {hasCoords && (
            <div className="flex flex-wrap items-center gap-2 print:hidden">
              <a href={exportUrl('csv')} className="neo-btn inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-medium">
                <Download size={13} /> CSV
              </a>
              <a href={exportUrl('geojson')} className="neo-btn inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-medium">
                <Download size={13} /> GeoJSON
              </a>
              <button type="button" onClick={() => window.print()} className="neo-btn inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-medium">
                <Printer size={13} /> Print summary
              </button>
            </div>
          )}
        </div>

        {!hasCoords ? (
          <div className="explore-panel rounded-2xl p-6 text-sm">
            Pick a location on the <Link to="/explore" className="font-semibold text-[var(--accent)] underline">Explore map</Link> first to inspect priority plantation zones.
          </div>
        ) : loading ? (
          <div className="explore-panel rounded-2xl p-6 text-sm text-[var(--text-secondary)]">Computing plantable-land mask and priority scores...</div>
        ) : (
          <>
            <div className="explore-panel flex flex-wrap items-center gap-4 rounded-2xl p-4 text-xs print:hidden">
              <label className="flex items-center gap-2">
                <span>Min score: <strong>{minScore}</strong></span>
                <input type="range" min={0} max={90} step={5} value={minScore} onChange={(e) => setMinScore(Number(e.target.value))} />
              </label>
              <label className="flex items-center gap-2">
                <span>Min plantable (ha): <strong>{minAreaHa}</strong></span>
                <input type="range" min={0} max={5} step={0.5} value={minAreaHa} onChange={(e) => setMinAreaHa(Number(e.target.value))} />
              </label>
              <label className="flex items-center gap-2">
                <span>Sort by:</span>
                <select value={sortBy} onChange={(e) => setSortBy(e.target.value as typeof sortBy)} className="inset-field rounded-lg px-2 py-1">
                  <option value="priority_score">Priority score</option>
                  <option value="trees_needed">Trees needed</option>
                  <option value="plantable_ha">Plantable area (ha)</option>
                </select>
              </label>
            </div>

            {rows.length === 0 ? (
              <div className="explore-panel flex items-center gap-3 rounded-2xl p-6 text-sm">
                <Trees size={18} className="text-[var(--accent)]" />
                <span>{data?.note || 'No suitable plantable land found in this area.'}</span>
              </div>
            ) : (
              <div className="explore-panel overflow-x-auto rounded-2xl p-4">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-[var(--line)] text-[11px] uppercase text-[var(--text-secondary)]">
                      <th className="py-2 pr-3">Rank</th>
                      <th className="py-2 pr-3">Unit</th>
                      <th className="py-2 pr-3">Score</th>
                      <th className="py-2 pr-3">Plantable (ha)</th>
                      <th className="py-2 pr-3">LST (°C)</th>
                      <th className="py-2 pr-3">NDVI</th>
                      <th className="py-2 pr-3">Trees (est.)</th>
                      <th className="py-2 pr-3">Cooling (estimate)</th>
                      <th className="py-2">Reason</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((u, idx) => (
                      <tr key={String(u.id ?? idx)} className="border-b border-[var(--line)]/50">
                        <td className="py-2.5 pr-3 font-semibold">#{String(u.rank ?? idx + 1)}</td>
                        <td className="py-2.5 pr-3 font-medium">{String(u.name ?? u.id)}</td>
                        <td className="py-2.5 pr-3 tabular-nums font-semibold text-[var(--accent)]">{Number(u.priority_score ?? 0).toFixed(1)}</td>
                        <td className="py-2.5 pr-3 tabular-nums">{Number(u.plantable_ha ?? 0).toFixed(2)}</td>
                        <td className="py-2.5 pr-3 tabular-nums">{u.lst_celsius != null ? Number(u.lst_celsius).toFixed(1) : '--'}</td>
                        <td className="py-2.5 pr-3 tabular-nums">{u.mean_ndvi != null ? Number(u.mean_ndvi).toFixed(2) : '--'}</td>
                        <td className="py-2.5 pr-3 tabular-nums">{u.trees_needed != null ? Number(u.trees_needed).toLocaleString() : '--'}</td>
                        <td className="py-2.5 pr-3 text-[11px] text-[var(--text-secondary)]">
                          {u.expected_cooling_c != null ? `~${Number(u.expected_cooling_c).toFixed(1)} °C (est.)` : 'Not enough evidence'}
                        </td>
                        <td className="py-2.5 text-[11px] text-[var(--text-secondary)]">{String(u.plantation_reasoning ?? '')}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  )
}

