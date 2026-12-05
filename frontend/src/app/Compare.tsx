import { useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { ArrowRight, Flame, Search, Sun, Moon, Trees } from 'lucide-react'
import {
  DEFAULT_RADIUS_KM,
  RADII_KM,
  formatPeriodLabel,
  type RadiusKm,
  type Season,
} from '../data/exploreData'

const COMPARE_PERIODS = ['summer', 'monsoon', 'winter', 'spring', 'autumn', 'last90'] as const
import {
  fetchLocalCorrelation,
  fetchLocalHotspots,
  fetchLocalPriorityZones,
  fetchLocalSummary,
  searchLocations,
  type LocalCorrelationData,
  type LocalHotspotsData,
  type LocalPriorityZonesData,
  type LocalSummaryData,
  type SearchLocationResult,
} from '../services/chhayaApi'

interface SideConfig {
  name: string
  lat: number
  lng: number
  radiusKm: RadiusKm
  period: Season
}

interface SideBundle {
  summary: LocalSummaryData | null
  hotspots: LocalHotspotsData | null
  priority: LocalPriorityZonesData | null
  correlation: LocalCorrelationData | null
  loading: boolean
  error: string | null
}

const DEFAULT_A: SideConfig = {
  name: 'Dharavi, Mumbai',
  lat: 19.043,
  lng: 72.855,
  radiusKm: DEFAULT_RADIUS_KM,
  period: 'Summer',
}

const DEFAULT_B: SideConfig = {
  name: 'Satara',
  lat: 17.6805,
  lng: 74.0183,
  radiusKm: DEFAULT_RADIUS_KM,
  period: 'Summer',
}

function useSideBundle(cfg: SideConfig): SideBundle {
  const [bundle, setBundle] = useState<SideBundle>({
    summary: null,
    hotspots: null,
    priority: null,
    correlation: null,
    loading: true,
    error: null,
  })

  useEffect(() => {
    const ctrl = new AbortController()
    setBundle((prev) => ({ ...prev, loading: true, error: null }))
    const pStr = String(cfg.period).toLowerCase()

    Promise.allSettled([
      fetchLocalSummary(cfg.lat, cfg.lng, cfg.radiusKm, pStr, cfg.name, ctrl.signal),
      fetchLocalHotspots(cfg.lat, cfg.lng, cfg.radiusKm, pStr, ctrl.signal),
      fetchLocalPriorityZones(cfg.lat, cfg.lng, cfg.radiusKm, pStr, ctrl.signal),
      fetchLocalCorrelation(cfg.lat, cfg.lng, cfg.radiusKm, pStr, ctrl.signal),
    ]).then(([sRes, hRes, pRes, cRes]) => {
      if (ctrl.signal.aborted) return
      setBundle({
        summary: sRes.status === 'fulfilled' ? sRes.value : null,
        hotspots: hRes.status === 'fulfilled' ? hRes.value : null,
        priority: pRes.status === 'fulfilled' ? pRes.value : null,
        correlation: cRes.status === 'fulfilled' ? cRes.value : null,
        loading: false,
        error:
          sRes.status === 'rejected'
            ? (sRes.reason instanceof Error ? sRes.reason.message : 'Unable to load area data.')
            : null,
      })
    })

    return () => ctrl.abort()
  }, [cfg.lat, cfg.lng, cfg.radiusKm, cfg.period, cfg.name])

  return bundle
}

function SideControls({
  label,
  config,
  onChange,
}: {
  label: string
  config: SideConfig
  onChange: (next: SideConfig) => void
}) {
  const [query, setQuery] = useState(config.name)
  const [results, setResults] = useState<SearchLocationResult[]>([])
  const [open, setOpen] = useState(false)

  useEffect(() => {
    setQuery(config.name)
  }, [config.name])

  useEffect(() => {
    const q = query.trim()
    if (q.length < 2 || q === config.name) {
      setResults([])
      return
    }
    const ctrl = new AbortController()
    const t = window.setTimeout(() => {
      searchLocations(q, ctrl.signal)
        .then((items) => {
          setResults(items)
          setOpen(items.length > 0)
        })
        .catch(() => {})
    }, 300)
    return () => {
      window.clearTimeout(t)
      ctrl.abort()
    }
  }, [query, config.name])

  return (
    <div className="space-y-2.5">
      <div className="flex items-center justify-between">
        <span className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[var(--accent)]">
          {label}
        </span>
        <Link
          to={`/explore?lat=${config.lat.toFixed(4)}&lng=${config.lng.toFixed(4)}&r=${config.radiusKm}&period=${String(config.period).toLowerCase()}&name=${encodeURIComponent(config.name)}`}
          className="inline-flex items-center gap-1 text-[11.5px] font-medium text-[var(--accent)] hover:underline"
        >
          <span>Open in Explore</span>
          <ArrowRight size={12} />
        </Link>
      </div>

      <div className="relative">
        <div className="inset-field flex items-center gap-2 rounded-[12px] px-3 py-2">
          <Search size={14} className="shrink-0 text-[var(--ink-2)]" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onFocus={() => results.length > 0 && setOpen(true)}
            aria-label={`${label} location search`}
            placeholder="Search city, suburb, town..."
            className="w-full bg-transparent text-[13px] text-[var(--ink)] outline-none"
          />
        </div>
        {open && results.length > 0 && (
          <div className="explore-panel absolute left-0 right-0 top-full z-30 mt-1 max-h-52 overflow-y-auto rounded-[12px] p-1">
            {results.map((item, idx) => (
              <button
                key={`${item.lat}-${item.lon}-${idx}`}
                type="button"
                onClick={() => {
                  setOpen(false)
                  setResults([])
                  onChange({
                    ...config,
                    name: item.name,
                    lat: Number(item.lat.toFixed(4)),
                    lng: Number(item.lon.toFixed(4)),
                  })
                }}
                className="flex w-full flex-col rounded-[8px] px-2.5 py-1.5 text-left hover:bg-[var(--surface-2)]"
              >
                <span className="text-[12.5px] font-medium text-[var(--ink)]">{item.name}</span>
                <span className="truncate text-[10.5px] text-[var(--ink-2)]">{item.display_name}</span>
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <select
          aria-label={`${label} season`}
          value={config.period}
          onChange={(e) => onChange({ ...config, period: e.target.value as Season })}
          className="rounded-[10px] border border-[var(--line)] bg-[var(--surface)] px-2.5 py-1 text-[12px] text-[var(--ink)]"
        >
          {COMPARE_PERIODS.map((s) => (
            <option key={s} value={s}>
              {formatPeriodLabel(String(s))}
            </option>
          ))}
        </select>

        <select
          aria-label={`${label} radius`}
          value={config.radiusKm}
          onChange={(e) => onChange({ ...config, radiusKm: Number(e.target.value) as RadiusKm })}
          className="rounded-[10px] border border-[var(--line)] bg-[var(--surface)] px-2.5 py-1 text-[12px] text-[var(--ink)]"
        >
          {RADII_KM.map((r) => (
            <option key={r} value={r}>
              {r} km radius
            </option>
          ))}
        </select>

        <span className="ml-auto tabular-nums text-[11px] text-[var(--ink-2)]">
          {config.lat.toFixed(4)}, {config.lng.toFixed(4)}
        </span>
      </div>
    </div>
  )
}

function MetricRow({
  label,
  aVal,
  bVal,
  diffText,
}: {
  label: string
  aVal: string
  bVal: string
  diffText?: string
}) {
  return (
    <tr className="border-t border-[var(--line)]">
      <td className="py-2.5 pr-3 text-[12.5px] font-medium text-[var(--ink-2)]">{label}</td>
      <td className="py-2.5 px-3 tabular-nums text-[13.5px] font-semibold text-[var(--ink)]">{aVal}</td>
      <td className="py-2.5 px-3 tabular-nums text-[13.5px] font-semibold text-[var(--ink)]">{bVal}</td>
      <td className="py-2.5 pl-3 tabular-nums text-[12px] text-[var(--ink-2)]">{diffText ?? '—'}</td>
    </tr>
  )
}

export function Compare() {
  const [params] = useSearchParams()
  const [isDark, setIsDark] = useState<boolean>(() => {
    if (typeof document === 'undefined') return false
    try {
      const saved = window.localStorage.getItem('chhaya-theme')
      if (saved === 'dark' || saved === 'light') return saved === 'dark'
    } catch {}
    return document.documentElement.classList.contains('dark')
  })

  useEffect(() => {
    document.documentElement.classList.remove('theme-dark')
    document.documentElement.classList.toggle('dark', isDark)
    try {
      localStorage.setItem('chhaya-theme', isDark ? 'dark' : 'light')
    } catch {}
  }, [isDark])

  const [sideA, setSideA] = useState<SideConfig>(() => {
    const lat = Number(params.get('lat'))
    const lng = Number(params.get('lng'))
    return Number.isFinite(lat) && Number.isFinite(lng) && params.has('lat')
      ? {
          name: params.get('name') || `${lat.toFixed(4)}, ${lng.toFixed(4)}`,
          lat,
          lng,
          radiusKm: (Number(params.get('r')) || DEFAULT_RADIUS_KM) as RadiusKm,
          period: (params.get('period') || 'Summer') as Season,
        }
      : DEFAULT_A
  })

  const [sideB, setSideB] = useState<SideConfig>(() => {
    const lat = Number(params.get('lat'))
    const lng = Number(params.get('lng'))
    if (Number.isFinite(lat) && Number.isFinite(lng) && params.has('lat')) {
      // Compare the same city across Summer vs Monsoon/Winter by default if came from Explore
      return {
        name: params.get('name') || `${lat.toFixed(4)}, ${lng.toFixed(4)}`,
        lat,
        lng,
        radiusKm: (Number(params.get('r')) || DEFAULT_RADIUS_KM) as RadiusKm,
        period: 'Winter',
      }
    }
    return DEFAULT_B
  })

  const a = useSideBundle(sideA)
  const b = useSideBundle(sideB)

  const toggleTheme = () => {
    setIsDark((prev) => !prev)
  }

  const sA = a.summary
  const sB = b.summary

  const lstDelta =
    sA?.lst_mean != null && sB?.lst_mean != null
      ? `${(sB.lst_mean - sA.lst_mean >= 0 ? '+' : '')}${(sB.lst_mean - sA.lst_mean).toFixed(1)} °C`
      : '—'
  const ndviDelta =
    sA?.ndvi_mean != null && sB?.ndvi_mean != null
      ? `${(sB.ndvi_mean - sA.ndvi_mean >= 0 ? '+' : '')}${(sB.ndvi_mean - sA.ndvi_mean).toFixed(3)}`
      : '—'
  const treeDelta =
    sA?.tree_cover_pct != null && sB?.tree_cover_pct != null
      ? `${(sB.tree_cover_pct - sA.tree_cover_pct >= 0 ? '+' : '')}${(sB.tree_cover_pct - sA.tree_cover_pct).toFixed(1)}%`
      : '—'
  const scoreDelta =
    sA?.health_score != null && sB?.health_score != null
      ? `${sB.health_score - sA.health_score >= 0 ? '+' : ''}${sB.health_score - sA.health_score} pts`
      : '—'

  return (
    <div className="min-h-screen bg-[var(--bg)] text-[var(--ink)]">
      <header className="sticky top-0 z-40 border-b border-[var(--line)] bg-[var(--surface)]/90 px-5 py-3 backdrop-blur">
        <div className="mx-auto grid max-w-6xl grid-cols-[1fr_auto] items-center gap-4 md:grid-cols-[1fr_auto_1fr]">
          <Link to="/" className="font-display flex justify-self-start items-center text-[24px] font-extrabold leading-none tracking-[-0.07em]">
            छा<span className="text-[var(--accent)]">YA</span>
          </Link>

          <nav className="hidden items-center justify-self-center gap-2 text-[13px] md:flex" aria-label="Primary">
            <Link to="/" className="inline-flex h-9 items-center rounded-[10px] px-3 text-[var(--ink-2)] hover:text-[var(--ink)]">Overview</Link>
            <Link to="/explore" className="inline-flex h-9 items-center rounded-[10px] px-3 text-[var(--ink-2)] hover:text-[var(--ink)]">Explore</Link>
            <Link to="/priority-zones" className="inline-flex h-9 items-center rounded-[10px] px-3 text-[var(--ink-2)] hover:text-[var(--ink)]">Priority zones</Link>
            <Link to="/compare" className="inline-flex h-9 items-center rounded-[10px] bg-[var(--accent)] px-3 font-medium text-[var(--on-accent)]">Compare</Link>
            <Link to="/method" className="inline-flex h-9 items-center rounded-[10px] px-3 text-[var(--ink-2)] hover:text-[var(--ink)]">Method</Link>
          </nav>

          <button
            type="button"
            onClick={toggleTheme}
            aria-label={isDark ? 'Switch to light theme' : 'Switch to dark theme'}
            className="inline-flex h-9 w-9 shrink-0 justify-self-end items-center justify-center rounded-[11px] border border-[var(--line)] bg-[var(--surface-2)] text-[var(--ink)] transition-colors hover:border-[var(--accent)]/50 hover:text-[var(--accent)]"
          >
            {isDark ? <Sun size={15} /> : <Moon size={15} />}
          </button>
        </div>
      </header>

      <main className="mx-auto max-w-6xl space-y-6 px-4 py-6 lg:px-6">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="font-display text-2xl font-semibold">Side-by-Side City & Season Comparison</h1>
            <p className="mt-1 text-[13px] text-[var(--ink-2)]">
              Compare live Sentinel-2 greenery, Landsat overpass temperature (~10:30 local time), hotspots, and plantation priorities between any two areas or seasons.
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              const prevA = sideA
              setSideA(sideB)
              setSideB(prevA)
            }}
            className="neo-btn rounded-[12px] px-3.5 py-2 text-[12px] font-medium"
          >
            Swap A ↔ B
          </button>
        </div>

        {/* Selectors */}
        <div className="grid gap-4 md:grid-cols-2">
          <div className="explore-panel rounded-[20px] p-4">
            <SideControls label="Area A" config={sideA} onChange={setSideA} />
            {a.loading && <p className="mt-2 text-[11px] text-[var(--ink-2)]">Computing live Earth Engine stats for Area A...</p>}
            {a.error && <p className="mt-2 text-[11px] text-[var(--heat)]">{a.error}</p>}
          </div>
          <div className="explore-panel rounded-[20px] p-4">
            <SideControls label="Area B" config={sideB} onChange={setSideB} />
            {b.loading && <p className="mt-2 text-[11px] text-[var(--ink-2)]">Computing live Earth Engine stats for Area B...</p>}
            {b.error && <p className="mt-2 text-[11px] text-[var(--heat)]">{b.error}</p>}
          </div>
        </div>

        {/* Summary Comparison Table */}
        <div className="explore-panel overflow-x-auto rounded-[20px] p-5">
          <table className="w-full text-left">
            <thead>
              <tr className="text-[11px] font-semibold uppercase tracking-[0.12em] text-[var(--ink-2)]">
                <th className="pb-3 pr-3">Metric</th>
                <th className="pb-3 px-3">A · {sideA.name} ({formatPeriodLabel(String(sideA.period))})</th>
                <th className="pb-3 px-3">B · {sideB.name} ({formatPeriodLabel(String(sideB.period))})</th>
                <th className="pb-3 pl-3">Difference (B − A)</th>
              </tr>
            </thead>
            <tbody>
              <MetricRow
                label="Area Canopy & Heat Score"
                aVal={sA?.health_score != null ? `${sA.health_score} / 100` : a.loading ? '...' : '--'}
                bVal={sB?.health_score != null ? `${sB.health_score} / 100` : b.loading ? '...' : '--'}
                diffText={scoreDelta}
              />
              <MetricRow
                label="Mean NDVI (Sentinel-2 10 m)"
                aVal={sA?.ndvi_mean != null ? sA.ndvi_mean.toFixed(3) : a.loading ? '...' : '--'}
                bVal={sB?.ndvi_mean != null ? sB.ndvi_mean.toFixed(3) : b.loading ? '...' : '--'}
                diffText={ndviDelta}
              />
              <MetricRow
                label="Overpass LST (~10:30 Landsat)"
                aVal={sA?.lst_mean != null ? `${sA.lst_mean.toFixed(1)} °C` : a.loading ? '...' : '--'}
                bVal={sB?.lst_mean != null ? `${sB.lst_mean.toFixed(1)} °C` : b.loading ? '...' : '--'}
                diffText={lstDelta}
              />
              <MetricRow
                label="LST P90 / Peak Heat"
                aVal={sA?.lst_p90 != null ? `${sA.lst_p90.toFixed(1)} °C (max ${sA.lst_max?.toFixed(1) ?? '--'})` : '--'}
                bVal={sB?.lst_p90 != null ? `${sB.lst_p90.toFixed(1)} °C (max ${sB.lst_max?.toFixed(1) ?? '--'})` : '--'}
              />
              <MetricRow
                label="Tree Canopy Share (NDVI > 0.4)"
                aVal={sA?.tree_cover_pct != null ? `${sA.tree_cover_pct.toFixed(1)}%` : '--'}
                bVal={sB?.tree_cover_pct != null ? `${sB.tree_cover_pct.toFixed(1)}%` : '--'}
                diffText={treeDelta}
              />
              <MetricRow
                label="Hotspot Share"
                aVal={sA?.hotspot_share != null ? `${(sA.hotspot_share * 100).toFixed(1)}%` : '--'}
                bVal={sB?.hotspot_share != null ? `${(sB.hotspot_share * 100).toFixed(1)}%` : '--'}
              />
              <MetricRow
                label="NDVI–LST Correlation (r / R²)"
                aVal={
                  a.correlation?.r != null
                    ? `r=${a.correlation.r.toFixed(2)} · R²=${a.correlation.r_squared?.toFixed(2) ?? '--'}`
                    : '--'
                }
                bVal={
                  b.correlation?.r != null
                    ? `r=${b.correlation.r.toFixed(2)} · R²=${b.correlation.r_squared?.toFixed(2) ?? '--'}`
                    : '--'
                }
              />
              <MetricRow
                label="Confidence (S2 / LST)"
                aVal={
                  sA?.meta
                    ? `${sA.meta.confidence} / ${sA.meta.lst_confidence ?? 'n/a'} (${sA.meta.scene_count} scenes)`
                    : '--'
                }
                bVal={
                  sB?.meta
                    ? `${sB.meta.confidence} / ${sB.meta.lst_confidence ?? 'n/a'} (${sB.meta.scene_count} scenes)`
                    : '--'
                }
              />
            </tbody>
          </table>
        </div>

        {/* Top Hotspots & Priority Zones Side by Side */}
        <div className="grid gap-4 md:grid-cols-2">
          {[
            { label: `A · ${sideA.name}`, bundle: a },
            { label: `B · ${sideB.name}`, bundle: b },
          ].map(({ label, bundle }) => (
            <div key={label} className="explore-panel space-y-3 rounded-[20px] p-4">
              <div className="text-[13px] font-semibold text-[var(--ink)]">{label} · Key Findings</div>
              <div className="inset-field rounded-[12px] p-3 text-[12px]">
                <div className="mb-1 flex items-center gap-1.5 font-semibold text-[var(--heat)]">
                  <Flame size={14} />
                  <span>Top Heat Hotspots ({bundle.hotspots?.items?.length ?? 0})</span>
                </div>
                {bundle.hotspots?.items?.slice(0, 3).map((item, idx) => (
                  <div key={idx} className="flex justify-between py-0.5 text-[11.5px] text-[var(--ink-2)]">
                    <span className="truncate">{String(item.name ?? 'H3 Unit')}</span>
                    <span className="ml-2 shrink-0 tabular-nums font-medium text-[var(--ink)]">
                      {item.lst_celsius != null ? `${Number(item.lst_celsius).toFixed(1)} °C` : '--'}
                    </span>
                  </div>
                )) || <span className="text-[11px] text-[var(--ink-2)]">No qualifying hotspots</span>}
              </div>

              <div className="inset-field rounded-[12px] p-3 text-[12px]">
                <div className="mb-1 flex items-center gap-1.5 font-semibold text-[var(--accent)]">
                  <Trees size={14} />
                  <span>Top Priority Planting Zones ({bundle.priority?.items?.length ?? 0})</span>
                </div>
                {bundle.priority?.items?.slice(0, 3).map((item, idx) => (
                  <div key={idx} className="flex justify-between py-0.5 text-[11.5px] text-[var(--ink-2)]">
                    <span className="truncate">{String(item.name ?? 'Zone')}</span>
                    <span className="ml-2 shrink-0 tabular-nums font-medium text-[var(--ink)]">
                      Score {item.priority_score != null ? Number(item.priority_score).toFixed(0) : '--'} ·{' '}
                      {item.trees_needed != null ? `${Number(item.trees_needed)} trees` : '--'}
                    </span>
                  </div>
                )) || <span className="text-[11px] text-[var(--ink-2)]">No plantable priority zones</span>}
              </div>
            </div>
          ))}
        </div>
      </main>
    </div>
  )
}
