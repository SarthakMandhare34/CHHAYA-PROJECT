import { useEffect, useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import {
  ArrowUpRight,
  Download,
  Flame,
  LocateFixed,
  MapPin,
  MessageSquare,
  Printer,
  Search,
  Send,
  Sparkles,
  Trees,
  Users,
} from 'lucide-react'
import { FloatingAppNav } from '../components/FloatingAppNav'
import {
  DEFAULT_RADIUS_KM,
  RADII_KM,
  formatPeriodLabel,
  type RadiusKm,
  type Season,
} from '../data/exploreData'
import {
  askPriorityZoneQuestion,
  explainPriorityZone,
  fetchLocalPriorityGeoJSON,
  fetchLocalPriorityZones,
  fetchLocalSummary,
  reverseGeocodeDetails,
  searchLocations,
  type LocalPriorityZonesData,
  type LocalSummaryData,
  type PriorityZoneExplanation,
  type PriorityZoneGeoJSON,
  type SearchLocationResult,
} from '../services/chhayaApi'
import { detectCurrentPosition } from '../utils/geolocation'
import PriorityZonesMap from '../components/explore/PriorityZonesMap'
import { VerifySourcesCard } from '../components/explore/VerifySourcesCard'
import { CoolingRecommendationsSection } from '../components/CoolingRecommendationsSection'

const API_BASE = (import.meta.env.VITE_API_URL as string | undefined)?.replace(/\/$/, '') || ''

const PRESET_CITIES: Array<{ name: string; lat: number; lng: number }> = [
  { name: 'Dombivli East', lat: 19.2112, lng: 73.0911 },
  { name: 'Thakurli', lat: 19.2266, lng: 73.0968 },
  { name: 'Dharavi, Mumbai', lat: 19.043, lng: 72.855 },
  { name: 'Nagpur', lat: 21.1458, lng: 79.0882 },
  { name: 'Bengaluru', lat: 12.9716, lng: 77.5946 },
]

const PERIOD_OPTIONS = [
  { value: 'summer', label: 'Summer' },
  { value: 'monsoon', label: 'Monsoon' },
  { value: 'winter', label: 'Winter' },
  { value: 'last_90_days', label: 'Last 90 days' },
  { value: 'last_12_months', label: 'Last 12 months' },
]

function parseRadiusParam(raw: string | null): RadiusKm {
  const n = Number(raw)
  return (RADII_KM.includes(n as RadiusKm) ? n : DEFAULT_RADIUS_KM) as RadiusKm
}

export function PriorityZones() {
  const [searchParams, setSearchParams] = useSearchParams()

  const initialLat = Number(searchParams.get('lat'))
  const initialLng = Number(searchParams.get('lng'))
  const hasParams = Number.isFinite(initialLat) && Number.isFinite(initialLng) && searchParams.has('lat')

  const [lat, setLat] = useState<number>(hasParams ? initialLat : PRESET_CITIES[0].lat)
  const [lng, setLng] = useState<number>(hasParams ? initialLng : PRESET_CITIES[0].lng)
  const [placeName, setPlaceName] = useState<string>(
    searchParams.get('name') || (hasParams ? `${initialLat.toFixed(4)}, ${initialLng.toFixed(4)}` : PRESET_CITIES[0].name),
  )
  const [radiusKm, setRadiusKm] = useState<RadiusKm>(() => parseRadiusParam(searchParams.get('r')))
  const [period, setPeriod] = useState<string>(() => (searchParams.get('period') || 'summer').toLowerCase())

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
      window.localStorage.setItem('chhaya-theme', isDark ? 'dark' : 'light')
    } catch {}
  }, [isDark])

  // Sync URL query params cleanly so deep links & sharing work
  useEffect(() => {
    const next = new URLSearchParams()
    next.set('lat', lat.toFixed(4))
    next.set('lng', lng.toFixed(4))
    next.set('r', String(radiusKm))
    next.set('period', period)
    if (placeName) next.set('name', placeName)
    setSearchParams(next, { replace: true })
  }, [lat, lng, radiusKm, period, placeName, setSearchParams])

  // Location search autocomplete
  const [query, setQuery] = useState(placeName)
  const [searchResults, setSearchResults] = useState<SearchLocationResult[]>([])
  const [searchOpen, setSearchOpen] = useState(false)
  const [locating, setLocating] = useState(false)
  const [locateNotice, setLocateNotice] = useState<string | null>(null)

  useEffect(() => {
    setQuery(placeName)
  }, [placeName])

  useEffect(() => {
    const q = query.trim()
    if (q.length < 2 || q === placeName) {
      setSearchResults([])
      return
    }
    const ctrl = new AbortController()
    const timer = window.setTimeout(() => {
      searchLocations(q, ctrl.signal)
        .then((res) => {
          if (!ctrl.signal.aborted) {
            setSearchResults(res)
            setSearchOpen(true)
          }
        })
        .catch(() => {})
    }, 260)
    return () => {
      window.clearTimeout(timer)
      ctrl.abort()
    }
  }, [query, placeName])

  const handleUseLocation = async () => {
    setLocating(true)
    setLocateNotice(null)
    const outcome = await detectCurrentPosition()
    if (!outcome.ok) {
      setLocating(false)
      setLocateNotice(outcome.message)
      return
    }
    const nextLat = Number(outcome.lat.toFixed(4))
    const nextLng = Number(outcome.lng.toFixed(4))
    setLat(nextLat)
    setLng(nextLng)
    setPlaceName(`${nextLat.toFixed(4)}, ${nextLng.toFixed(4)}`)
    try {
      const details = await reverseGeocodeDetails(nextLat, nextLng)
      const label = details.name || details.display_name?.split(',')[0]?.trim()
      if (label) setPlaceName(label)
    } catch {
      // Keep coordinate label if reverse geocode fails
    } finally {
      setLocating(false)
    }
  }

  // Real data fetching (priority list + geojson polygons + summary context)
  const [data, setData] = useState<LocalPriorityZonesData | null>(null)
  const [geojson, setGeojson] = useState<PriorityZoneGeoJSON | null>(null)
  const [summary, setSummary] = useState<LocalSummaryData | null>(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    const ctrl = new AbortController()
    setLoading(true)
    Promise.allSettled([
      fetchLocalPriorityZones(lat, lng, radiusKm, period, ctrl.signal, 200),
      fetchLocalPriorityGeoJSON(lat, lng, radiusKm, period, ctrl.signal, 200),
      fetchLocalSummary(lat, lng, radiusKm, period, placeName, ctrl.signal),
    ]).then(([pRes, gRes, sRes]) => {
      if (ctrl.signal.aborted) return
      setData(pRes.status === 'fulfilled' ? pRes.value : null)
      setGeojson(gRes.status === 'fulfilled' ? gRes.value : null)
      setSummary(sRes.status === 'fulfilled' ? sRes.value : null)
      setLoading(false)
    })
    return () => ctrl.abort()
  }, [lat, lng, radiusKm, period, placeName])

  // Support deep link scrolling to #ai-cooling-recommendations once loaded
  useEffect(() => {
    if (loading || typeof window === 'undefined') return
    if (window.location.hash === '#ai-cooling-recommendations') {
      document.getElementById('ai-cooling-recommendations')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    }
  }, [loading])

  // Filters & selection
  const [minScore, setMinScore] = useState(0)
  const [minAreaHa, setMinAreaHa] = useState(0)
  const [tableFilter, setTableFilter] = useState('')
  const [sortBy, setSortBy] = useState<'priority_score' | 'trees_needed' | 'plantable_ha' | 'lst_celsius' | 'lowest_ndvi'>('priority_score')
  const [selectedId, setSelectedId] = useState<string | null>(null)

  const rows = useMemo(() => {
    const items = (data?.items ?? []) as Array<Record<string, unknown>>
    const q = tableFilter.trim().toLowerCase()
    return items
      .filter((u) => {
        const scoreOk = Number(u.priority_score ?? 0) >= minScore
        const areaOk = Number(u.plantable_ha ?? 0) >= minAreaHa
        if (!scoreOk || !areaOk) return false
        if (!q) return true
        return String(u.name ?? u.id ?? '').toLowerCase().includes(q)
      })
      .sort((a, b) => {
        if (sortBy === 'lowest_ndvi') {
          return Number(a.mean_ndvi ?? 9) - Number(b.mean_ndvi ?? 9)
        }
        return Number(b[sortBy] ?? 0) - Number(a[sortBy] ?? 0)
      })
  }, [data, minScore, minAreaHa, tableFilter, sortBy])

  // Keep selected zone synced with first row when data updates
  useEffect(() => {
    if (rows.length === 0) {
      setSelectedId(null)
      return
    }
    const stillVisible = selectedId && rows.some((r) => String(r.id) === selectedId)
    if (!stillVisible) {
      setSelectedId(String(rows[0].id))
    }
  }, [rows, selectedId])

  const selectedZone = useMemo(
    () => rows.find((r) => String(r.id) === selectedId) ?? rows[0] ?? null,
    [rows, selectedId],
  )

  const selectedGeoFeature = useMemo(
    () => geojson?.features?.find((f) => String(f.properties.id) === String(selectedZone?.id ?? '')) ?? null,
    [geojson, selectedZone],
  )

  const areaContext = useMemo(
    () => ({
      place_name: placeName,
      lat: Number(lat.toFixed(4)),
      lng: Number(lng.toFixed(4)),
      radius_km: radiusKm,
      period,
      area_lst_mean: summary?.lst_mean ?? null,
      area_ndvi_mean: summary?.ndvi_mean ?? null,
      area_tree_cover_pct: summary?.tree_cover_pct ?? null,
      total_candidate_zones: rows.length,
    }),
    [placeName, lat, lng, radiusKm, period, summary, rows.length],
  )

  // AI Explanation & Q&A state for currently selected Priority Zone
  const [aiExplain, setAiExplain] = useState<PriorityZoneExplanation | null>(null)
  const [aiExplainLoading, setAiExplainLoading] = useState(false)
  const [qaMessages, setQaMessages] = useState<Array<{ role: 'user' | 'assistant'; content: string; model?: string }>>([])
  const [qaInput, setQaInput] = useState('')
  const [qaAsking, setQaAsking] = useState(false)

  useEffect(() => {
    if (!selectedZone) {
      setAiExplain(null)
      return
    }
    const ctrl = new AbortController()
    setAiExplainLoading(true)
    setQaMessages([])
    const zonePayload = {
      ...selectedZone,
      population: selectedZone.population ?? selectedGeoFeature?.properties?.population ?? null,
    }
    explainPriorityZone(zonePayload, areaContext, ctrl.signal)
      .then((res) => {
        if (!ctrl.signal.aborted) {
          setAiExplain(res)
          setAiExplainLoading(false)
        }
      })
      .catch(() => {
        if (!ctrl.signal.aborted) setAiExplainLoading(false)
      })
    return () => ctrl.abort()
  }, [selectedZone, selectedGeoFeature, areaContext])

  const handleAskQuestion = async (rawQuestion?: string) => {
    const q = (rawQuestion ?? qaInput).trim()
    if (!q || !selectedZone || qaAsking) return
    if (!rawQuestion) setQaInput('')
    const historySnapshot = qaMessages.map((m) => ({ role: m.role, content: m.content }))
    setQaMessages((prev) => [...prev, { role: 'user', content: q }])
    setQaAsking(true)
    try {
      const zonePayload = {
        ...selectedZone,
        population: selectedZone.population ?? selectedGeoFeature?.properties?.population ?? null,
      }
      const res = await askPriorityZoneQuestion(q, zonePayload, areaContext, historySnapshot)
      setQaMessages((prev) => [
        ...prev,
        {
          role: 'assistant',
          content: res?.answer || 'Unable to generate an answer right now.',
          model: res?.ai_generated ? res.model_used : 'fallback',
        },
      ])
    } finally {
      setQaAsking(false)
    }
  }

  // Summary metrics computed directly from ranked rows
  const stats = useMemo(() => {
    let totalHa = 0
    let totalTrees = 0
    let maxScore = 0
    let maxLst: number | null = null
    let maxCooling: number | null = null
    for (const r of rows) {
      totalHa += Number(r.plantable_ha ?? 0)
      totalTrees += Number(r.trees_needed ?? 0)
      const s = Number(r.priority_score ?? 0)
      if (s > maxScore) maxScore = s
      if (r.lst_celsius != null) {
        const v = Number(r.lst_celsius)
        if (maxLst === null || v > maxLst) maxLst = v
      }
      if (r.expected_cooling_c != null) {
        const c = Number(r.expected_cooling_c)
        if (maxCooling === null || c > maxCooling) maxCooling = c
      }
    }
    return {
      totalHa: round2(totalHa),
      totalTrees,
      maxScore,
      maxLst,
      maxCooling,
    }
  }, [rows])

  const exportUrl = (fmt: 'csv' | 'geojson') =>
    `${API_BASE}/api/v1/local/priority-zones?lat=${lat.toFixed(4)}&lng=${lng.toFixed(4)}&r=${radiusKm}&period=${encodeURIComponent(period)}&limit=200&format=${fmt}`

  const querySuffix = `lat=${lat.toFixed(4)}&lng=${lng.toFixed(4)}&r=${radiusKm}&period=${encodeURIComponent(period)}${placeName ? `&name=${encodeURIComponent(placeName)}` : ''}`
  const exploreLink = `/explore?${querySuffix}`

  return (
    <div className="chhaya-app-bg min-h-screen pb-28 text-[var(--ink)] md:pb-12">
      <FloatingAppNav
        isDark={isDark}
        onToggleTheme={() => setIsDark((v) => !v)}
        querySuffix={querySuffix}
        mobileTitle="Plantation zone"
        rightSlot={
          <Link
            to={exploreLink}
            className="neo-btn hidden items-center gap-1 rounded-[11px] px-3 py-1.5 text-[12px] font-medium text-[var(--ink)] sm:inline-flex"
          >
            <span>Open Explore map</span>
            <ArrowUpRight size={13} />
          </Link>
        }
      />

      <main className="mx-auto max-w-7xl space-y-5 px-3.5 py-4 sm:px-5 lg:px-6 lg:py-6">
        {/* Title & Exports */}
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <div className="inline-flex items-center gap-1.5 rounded-full border border-[var(--line)] bg-[var(--surface)] px-2.5 py-0.5 text-[11px] font-semibold uppercase tracking-[0.12em] text-[var(--accent)]">
              <Trees size={12} />
              <span>Stage 4 Plantation Planner</span>
            </div>
            <h1 className="font-display mt-2 text-2xl font-semibold tracking-tight lg:text-3xl">
              Plantation Zones · {placeName}
            </h1>
            <p className="mt-1 text-[12.5px] text-[var(--ink-2)]">
              Score = 40% surface heat anomaly + 30% vegetation deficit + 20% WorldPop density + 10% vulnerable sites, masked by ESA WorldCover &amp; Google Open Buildings.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 print:hidden">
            <a
              href={exportUrl('csv')}
              className="neo-btn inline-flex items-center gap-1.5 rounded-[12px] px-3.5 py-2 text-[12px] font-medium text-[var(--ink)]"
            >
              <Download size={13} /> Export CSV
            </a>
            <a
              href={exportUrl('geojson')}
              className="neo-btn inline-flex items-center gap-1.5 rounded-[12px] px-3.5 py-2 text-[12px] font-medium text-[var(--ink)]"
            >
              <Download size={13} /> GeoJSON
            </a>
            <button
              type="button"
              onClick={() => window.print()}
              className="neo-btn inline-flex items-center gap-1.5 rounded-[12px] px-3.5 py-2 text-[12px] font-medium text-[var(--ink)]"
            >
              <Printer size={13} /> Print brief
            </button>
          </div>
        </div>

        {/* Location Search, Presets, Radius & Season Controls */}
        <section className="explore-panel p-4 print:hidden">
          <div className="grid gap-3 md:grid-cols-[1.4fr_auto_auto_auto] md:items-center">
            <div className="relative">
              <div className="inset-field flex min-h-[42px] items-center gap-2 rounded-[12px] px-3">
                <Search size={14} className="shrink-0 text-[var(--ink-2)]" />
                <input
                  type="text"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  onFocus={() => searchResults.length > 0 && setSearchOpen(true)}
                  placeholder="Search city, locality, town, or ward..."
                  aria-label="Search city or locality for priority zones"
                  className="w-full bg-transparent text-[13px] text-[var(--ink)] outline-none placeholder:text-[var(--ink-2)]/70"
                />
              </div>

              {searchOpen && searchResults.length > 0 && (
                <div className="explore-panel absolute left-0 right-0 top-[46px] z-30 max-h-60 overflow-y-auto rounded-[14px] p-1 shadow-xl">
                  {searchResults.map((res, idx) => (
                    <button
                      key={`${res.lat}-${res.lon}-${idx}`}
                      type="button"
                      onClick={() => {
                        setLat(res.lat)
                        setLng(res.lon)
                        setPlaceName(res.name)
                        setSearchOpen(false)
                      }}
                      className="flex w-full items-start gap-2 rounded-[10px] px-2.5 py-2 text-left text-[12.5px] hover:bg-[var(--surface-2)]"
                    >
                      <MapPin size={13} className="mt-0.5 shrink-0 text-[var(--accent)]" />
                      <div>
                        <div className="font-semibold text-[var(--ink)]">{res.name}</div>
                        <div className="line-clamp-1 text-[11px] text-[var(--ink-2)]">{res.display_name}</div>
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={handleUseLocation}
              disabled={locating}
              className="neo-btn inline-flex h-[42px] items-center justify-center gap-1.5 rounded-[12px] px-3.5 text-[12.5px] font-medium text-[var(--ink)] disabled:opacity-50"
            >
              <LocateFixed size={14} className="text-[var(--accent)]" />
              <span>{locating ? 'Locating...' : 'Use my location'}</span>
            </button>

            <div className="inset-field inline-flex h-[42px] items-center rounded-[12px] p-1">
              {RADII_KM.map((rad) => (
                <button
                  key={rad}
                  type="button"
                  onClick={() => setRadiusKm(rad)}
                  className={`h-[32px] rounded-[9px] px-2.5 text-[12px] font-medium transition ${
                    radiusKm === rad ? 'neo-btn-accent font-semibold' : 'text-[var(--ink-2)] hover:text-[var(--ink)]'
                  }`}
                >
                  {rad} km
                </button>
              ))}
            </div>

            <select
              aria-label="Analysis season or window"
              value={period}
              onChange={(e) => setPeriod(e.target.value)}
              className="inset-field h-[42px] rounded-[12px] px-3 text-[12.5px] font-medium text-[var(--ink)] outline-none"
            >
              {PERIOD_OPTIONS.map((p) => (
                <option key={p.value} value={p.value}>
                  {p.label}
                </option>
              ))}
            </select>
          </div>

          <div className="mt-2.5 flex flex-wrap items-center gap-1.5 text-[11px]">
            {locateNotice && <span className="mr-2 text-[var(--heat)]">{locateNotice}</span>}
            <span className="text-[var(--ink-2)]">Quick cities:</span>
            {PRESET_CITIES.map((city) => {
              const active = Math.abs(city.lat - lat) < 0.005 && Math.abs(city.lng - lng) < 0.005
              return (
                <button
                  key={city.name}
                  type="button"
                  onClick={() => {
                    setLat(city.lat)
                    setLng(city.lng)
                    setPlaceName(city.name)
                  }}
                  className={`rounded-full px-3 py-1 text-[11px] transition ${
                    active
                      ? 'neo-btn-accent font-semibold'
                      : 'neo-btn text-[var(--ink-2)] hover:text-[var(--ink)]'
                  }`}
                >
                  {city.name}
                </button>
              )
            })}
          </div>
        </section>

        {/* KPI Strip */}
        <section className="grid gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
          <div className="neu-card rounded-[18px] p-4">
            <div className="text-[11px] font-semibold uppercase tracking-[0.1em] text-[var(--ink-2)]">Plantable Land</div>
            <div className="mt-1 flex items-baseline gap-2">
              <span className="font-display text-2xl font-bold tabular-nums text-[var(--ink)]">
                {loading ? '--' : `${stats.totalHa.toFixed(1)} ha`}
              </span>
              <span className="text-[11.5px] text-[var(--ink-2)]">{rows.length} zones</span>
            </div>
            <div className="mt-1 text-[11px] text-[var(--ink-2)]">ESA WorldCover bare &amp; grass, NDVI &lt; 0.30</div>
          </div>

          <div className="neu-card rounded-[18px] p-4">
            <div className="text-[11px] font-semibold uppercase tracking-[0.1em] text-[var(--ink-2)]">Estimated Trees Needed</div>
            <div className="mt-1 flex items-baseline gap-2">
              <span className="font-display text-2xl font-bold tabular-nums text-[var(--accent)]">
                {loading ? '--' : stats.totalTrees.toLocaleString()}
              </span>
              <span className="text-[11.5px] text-[var(--ink-2)]">trees</span>
            </div>
            <div className="mt-1 text-[11px] text-[var(--ink-2)]">Estimated at ~20 m² mature canopy per tree</div>
          </div>

          <div className="neu-card rounded-[18px] p-4">
            <div className="text-[11px] font-semibold uppercase tracking-[0.1em] text-[var(--ink-2)]">Top Zone Score &amp; Heat</div>
            <div className="mt-1 flex items-baseline gap-2">
              <span className="font-display text-2xl font-bold tabular-nums text-[var(--heat)]">
                {loading ? '--' : `${stats.maxScore.toFixed(1)}/100`}
              </span>
              {stats.maxLst != null && (
                <span className="text-[12px] font-semibold tabular-nums text-[var(--ink)]">
                  Peak {stats.maxLst.toFixed(1)} °C
                </span>
              )}
            </div>
            <div className="mt-1 text-[11px] text-[var(--ink-2)]">
              Landsat 8/9 ({formatPeriodLabel(period)})
            </div>
          </div>

          <div className="neu-card rounded-[18px] p-4">
            <div className="text-[11px] font-semibold uppercase tracking-[0.1em] text-[var(--ink-2)]">Area Baseline &amp; Cooling</div>
            <div className="mt-1 flex items-baseline gap-2">
              <span className="font-display text-2xl font-bold tabular-nums text-[var(--ink)]">
                {summary?.lst_mean != null ? `${summary.lst_mean.toFixed(1)} °C` : '--'}
              </span>
              <span className="text-[12px] tabular-nums text-[var(--ink-2)]">
                NDVI {summary?.ndvi_mean != null ? summary.ndvi_mean.toFixed(2) : '--'}
              </span>
            </div>
            <div className="mt-1 text-[11px] text-[var(--ink-2)]">
              {stats.maxCooling != null
                ? `Up to ~${stats.maxCooling.toFixed(1)} °C local cooling estimated`
                : `Tree cover ${summary?.tree_cover_pct != null ? `${summary.tree_cover_pct.toFixed(1)}%` : '--'}`}
            </div>
          </div>
        </section>

        {/* Interactive Priority Map + Selected Zone Plan Inspector */}
        {loading ? (
          <div className="glass-panel flex h-[280px] flex-col items-center justify-center gap-3.5 p-6 text-center text-sm text-[var(--ink-2)]">
            <div className="inset-field h-2 w-56 overflow-hidden rounded-full p-0.5">
              <div className="chhaya-sweep-bar h-full w-24 rounded-full bg-[var(--accent)]" />
            </div>
            <span>Computing ESA WorldCover plantable mask, Landsat LST heat, and H3 priority scores for {placeName}...</span>
          </div>
        ) : rows.length === 0 ? (
          <div className="explore-panel flex items-center gap-3 p-6 text-sm">
            <Trees size={18} className="text-[var(--accent)]" />
            <span>{data?.note || 'No suitable plantable land found matching current filters.'}</span>
          </div>
        ) : (
          <section className="grid gap-5 lg:grid-cols-12">
            {/* Map */}
            <div className="explore-panel p-3 lg:col-span-7">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2 px-1">
                <div className="text-[12.5px] font-semibold text-[var(--ink)]">
                  Priority Hexagon Map ({rows.length} candidate H3 cells)
                </div>
                <div className="text-[11px] text-[var(--ink-2)]">
                  Click any hex or #1–#5 marker to inspect its plantation plan
                </div>
              </div>
              <PriorityZonesMap
                center={[lat, lng]}
                radiusKm={radiusKm}
                geojson={geojson}
                selectedId={selectedId}
                onSelectZone={setSelectedId}
              />
            </div>

            {/* Selected Zone Inspector */}
            <div className="explore-panel flex flex-col justify-between gap-4 p-5 lg:col-span-5">
              {selectedZone && (
                <>
                  <div className="space-y-4">
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <span className="inline-flex items-center gap-1 rounded-full bg-[var(--accent)]/15 px-2.5 py-0.5 text-[11px] font-bold text-[var(--accent)]">
                          Priority Rank #{String(selectedZone.rank ?? 1)}
                        </span>
                        <h2 className="font-display mt-1.5 text-xl font-semibold text-[var(--ink)]">
                          {String(selectedZone.name ?? selectedZone.id)}
                        </h2>
                        <div className="mt-0.5 text-[11.5px] text-[var(--ink-2)]">
                          {selectedZone.distance_km != null
                            ? `${Number(selectedZone.distance_km).toFixed(1)} km ${String(selectedZone.direction || '')} of ${placeName}`
                            : placeName}
                        </div>
                      </div>

                      <div className="neu-card shrink-0 rounded-[16px] px-3.5 py-2 text-center">
                        <div className="text-[10px] font-semibold uppercase tracking-[0.08em] text-[var(--ink-2)]">Score</div>
                        <div className="font-display text-2xl font-bold tabular-nums text-[var(--heat)]">
                          {Number(selectedZone.priority_score ?? 0).toFixed(1)}
                        </div>
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-2.5">
                      <div className="inset-field flex-col items-start rounded-[12px] p-2.5">
                        <span className="text-[10.5px] text-[var(--ink-2)]">Plantable Area</span>
                        <span className="mt-0.5 text-base font-bold tabular-nums text-[var(--ink)]">
                          {Number(selectedZone.plantable_ha ?? 0).toFixed(2)} ha
                        </span>
                      </div>
                      <div className="inset-field flex-col items-start rounded-[12px] p-2.5">
                        <span className="text-[10.5px] text-[var(--ink-2)]">Trees Needed</span>
                        <span className="mt-0.5 text-base font-bold tabular-nums text-[var(--accent)]">
                          {selectedZone.trees_needed != null ? Number(selectedZone.trees_needed).toLocaleString() : '--'}
                        </span>
                      </div>
                      <div className="inset-field flex-col items-start rounded-[12px] p-2.5">
                        <span className="flex items-center gap-1 text-[10.5px] text-[var(--ink-2)]">
                          <Flame size={11} className="text-[var(--heat)]" /> Surface Temp
                        </span>
                        <span className="mt-0.5 text-base font-bold tabular-nums text-[var(--ink)]">
                          {selectedZone.lst_celsius != null ? `${Number(selectedZone.lst_celsius).toFixed(1)} °C` : '--'}
                        </span>
                      </div>
                      <div className="inset-field flex-col items-start rounded-[12px] p-2.5">
                        <span className="text-[10.5px] text-[var(--ink-2)]">Vegetation (NDVI)</span>
                        <span className="mt-0.5 text-base font-bold tabular-nums text-[var(--ink)]">
                          {selectedZone.mean_ndvi != null ? Number(selectedZone.mean_ndvi).toFixed(2) : '--'}
                        </span>
                      </div>
                    </div>

                    <div className="inset-field rounded-[14px] p-3 text-[12px]">
                      <div className="flex items-center justify-between text-[11px] font-semibold text-[var(--ink)]">
                        <span>Scoring Factors &amp; Exposure</span>
                        {selectedGeoFeature?.properties?.population != null && (
                          <span className="inline-flex items-center gap-1 font-normal text-[var(--ink-2)]">
                            <Users size={11} /> ~{Math.round(Number(selectedGeoFeature.properties.population)).toLocaleString()} residents
                          </span>
                        )}
                      </div>
                      <div className="mt-2 flex h-2 overflow-hidden rounded-full bg-[var(--surface)]">
                        <div className="bg-[#ea580c]" style={{ width: '40%' }} title="Heat anomaly 40%" />
                        <div className="bg-[#eab308]" style={{ width: '30%' }} title="Vegetation deficit 30%" />
                        <div className="bg-[#2563eb]" style={{ width: '20%' }} title="WorldPop density 20%" />
                        <div className="bg-[#16a34a]" style={{ width: '10%' }} title="Vulnerable sites 10%" />
                      </div>
                      <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-0.5 text-[10.5px] text-[var(--ink-2)]">
                        <span>Heat 40%</span>
                        <span>NDVI Deficit 30%</span>
                        <span>Population 20%</span>
                        <span>Sites 10%</span>
                      </div>
                    </div>

                    <div className="space-y-1.5 text-[12px] leading-relaxed text-[var(--ink-2)]">
                      <p>{String(selectedZone.plantation_reasoning || '')}</p>
                      <p className="font-medium text-[var(--ink)]">
                        {selectedZone.expected_cooling_c != null
                          ? `Cooling estimate: ~${Number(selectedZone.expected_cooling_c).toFixed(1)} °C local reduction if NDVI reaches 0.40.`
                          : String(selectedZone.cooling_note || 'Cooling estimate requires stronger local pixel R² (>= 0.10).')}
                      </p>
                    </div>
                  </div>

                  <Link
                    to={exploreLink}
                    className="neo-btn-accent inline-flex w-full items-center justify-center gap-2 rounded-[12px] px-4 py-2.5 text-[13px] font-semibold"
                  >
                    <span>Inspect neighborhood on Explore map</span>
                    <ArrowUpRight size={15} />
                  </Link>
                </>
              )}
            </div>
          </section>
        )}

        {/* Why This Area Should Be Selected · Grounded CHAAYA AI Advisor + Q&A */}
        {!loading && selectedZone && (
          <section className="explore-panel space-y-5 p-5 lg:p-6">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <div className="inline-flex items-center gap-1.5 rounded-full bg-[var(--accent)]/12 px-2.5 py-0.5 text-[11px] font-semibold text-[var(--accent)]">
                  <Sparkles size={12} />
                  <span>Why Select This Area · Grounded AI Justification</span>
                </div>
                <h2 className="font-display mt-1.5 text-xl font-semibold text-[var(--ink)]">
                  {aiExplain?.headline || `Why #${String(selectedZone.rank ?? 1)} ${String(selectedZone.name ?? selectedZone.id)} should be prioritized`}
                </h2>
              </div>

              {aiExplain && (
                <span className="rounded-full border border-[var(--line)] bg-[var(--surface-2)] px-2.5 py-1 font-mono text-[10.5px] text-[var(--ink-2)]">
                  {aiExplain.ai_generated ? `LLM · ${aiExplain.model_used}` : 'Data Summary'}
                </span>
              )}
            </div>

            <div className="grid gap-5 lg:grid-cols-12">
              {/* Left: Detailed Rationale + Key Drivers + Action Plan */}
              <div className="space-y-4 lg:col-span-7">
                {aiExplainLoading ? (
                  <div className="space-y-2.5 rounded-[14px] border border-[var(--line)] bg-[var(--surface-2)] p-4">
                    <div className="h-3.5 w-4/5 animate-pulse rounded bg-[var(--line)]/50" />
                    <div className="h-3.5 w-full animate-pulse rounded bg-[var(--line)]/50" />
                    <div className="h-3.5 w-2/3 animate-pulse rounded bg-[var(--line)]/50" />
                    <p className="pt-1 text-[11px] text-[var(--ink-2)]">
                      Generating grounded plantation justification from Sentinel-2, Landsat 8/9 &amp; WorldCover telemetry...
                    </p>
                  </div>
                ) : aiExplain ? (
                  <>
                    <p className="inset-field rounded-[14px] p-4 text-[13.5px] leading-relaxed text-[var(--ink)]">
                      {aiExplain.why_selected}
                    </p>

                    {aiExplain.key_drivers.length > 0 && (
                      <div className="grid gap-2.5 sm:grid-cols-3">
                        {aiExplain.key_drivers.map((drv, i) => (
                          <div key={i} className="neu-card rounded-[14px] p-3">
                            <div className="text-[10.5px] font-semibold uppercase tracking-[0.06em] text-[var(--ink-2)]">
                              {drv.factor}
                            </div>
                            <div className="mt-1 text-[14px] font-bold text-[var(--accent)]">{drv.metric}</div>
                            <div className="mt-1 text-[11.5px] leading-snug text-[var(--ink-2)]">{drv.impact}</div>
                          </div>
                        ))}
                      </div>
                    )}

                    <div className="grid gap-3 md:grid-cols-2">
                      {aiExplain.action_plan.length > 0 && (
                        <div className="neu-card rounded-[14px] p-3.5">
                          <div className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--ink-2)]">
                            Field Implementation Steps
                          </div>
                          <ul className="mt-2 space-y-1.5 text-[12px] text-[var(--ink)]">
                            {aiExplain.action_plan.map((step, idx) => (
                              <li key={idx} className="flex items-start gap-2">
                                <span className="mt-0.5 inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-[var(--accent)]/15 text-[10px] font-bold text-[var(--accent)]">
                                  {idx + 1}
                                </span>
                                <span>{step}</span>
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}

                      {aiExplain.recommended_species.length > 0 && (
                        <div className="neu-card rounded-[14px] p-3.5">
                          <div className="text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--ink-2)]">
                            Suggested Native Shade Species
                          </div>
                          <div className="mt-2 space-y-2 text-[12px]">
                            {aiExplain.recommended_species.map((sp, idx) => (
                              <div key={idx} className="rounded-[8px] bg-[var(--surface-2)] px-2.5 py-1.5">
                                <div className="font-semibold text-[var(--ink)]">
                                  {sp.common}{' '}
                                  <span className="font-normal italic text-[11px] text-[var(--ink-2)]">
                                    ({sp.scientific})
                                  </span>
                                </div>
                                <div className="text-[11px] text-[var(--ink-2)]">{sp.benefit}</div>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  </>
                ) : null}
              </div>

              {/* Right: Interactive Ask CHAAYA AI Chat */}
              <div className="glass-panel flex flex-col justify-between p-4 lg:col-span-5">
                <div className="space-y-3">
                  <div className="flex items-center gap-2 text-[13px] font-semibold text-[var(--ink)]">
                    <MessageSquare size={15} className="text-[var(--accent)]" />
                    <span>Ask CHAAYA AI about #{String(selectedZone.rank ?? 1)} {String(selectedZone.name ?? '')}</span>
                  </div>
                  <p className="text-[11px] text-[var(--ink-2)]">
                    Trained on CHAAYA’s Priority Scoring (40/30/20/10), ESA WorldCover plantable masks, and Landsat thermal readings.
                  </p>

                  {/* Suggested question chips */}
                  <div className="flex flex-wrap gap-1.5">
                    {[
                      'Why is this zone ranked higher than neighbors?',
                      'How is the plantable hectare area verified?',
                      'How much heat reduction can these trees give?',
                      'What makes these species suitable here?',
                    ].map((prompt) => (
                      <button
                        key={prompt}
                        type="button"
                        disabled={qaAsking}
                        onClick={() => void handleAskQuestion(prompt)}
                        className="neo-btn rounded-full px-3 py-1 text-left text-[11px] text-[var(--ink-2)] hover:text-[var(--ink)] disabled:opacity-50"
                      >
                        {prompt}
                      </button>
                    ))}
                  </div>

                  {/* Conversation feed */}
                  {qaMessages.length > 0 && (
                    <div className="max-h-56 space-y-2 overflow-y-auto rounded-[10px] border border-[var(--line)] bg-[var(--surface)] p-3">
                      {qaMessages.map((msg, i) => (
                        <div
                          key={i}
                          className={`rounded-[10px] px-3 py-2 text-[12px] leading-relaxed ${
                            msg.role === 'user'
                              ? 'ml-6 bg-[var(--accent)]/15 font-medium text-[var(--ink)]'
                              : 'mr-4 border border-[var(--line)] bg-[var(--surface-2)] text-[var(--ink)]'
                          }`}
                        >
                          <div className="mb-0.5 flex items-center justify-between text-[10px] font-semibold uppercase tracking-[0.06em] text-[var(--ink-2)]">
                            <span>{msg.role === 'user' ? 'You' : 'CHAAYA AI'}</span>
                            {msg.model && <span className="font-mono font-normal">{msg.model}</span>}
                          </div>
                          <div className="whitespace-pre-line">{msg.content}</div>
                        </div>
                      ))}
                      {qaAsking && (
                        <div className="text-[11px] italic text-[var(--ink-2)]">
                          Analyzing zone telemetry and formulating answer...
                        </div>
                      )}
                    </div>
                  )}
                </div>

                <form
                  onSubmit={(e) => {
                    e.preventDefault()
                    void handleAskQuestion()
                  }}
                  className="mt-3 flex items-center gap-2 print:hidden"
                >
                  <input
                    type="text"
                    value={qaInput}
                    onChange={(e) => setQaInput(e.target.value)}
                    placeholder="Ask why this area was chosen, cooling, trees..."
                    className="inset-field h-10 flex-1 rounded-[10px] px-3 text-[12.5px] text-[var(--ink)] outline-none placeholder:text-[var(--ink-2)]/70"
                  />
                  <button
                    type="submit"
                    disabled={qaAsking || !qaInput.trim()}
                    className="neo-btn-accent inline-flex h-10 items-center gap-1.5 rounded-[10px] px-3.5 text-[12.5px] font-semibold disabled:opacity-50"
                  >
                    <Send size={13} />
                    <span>Ask</span>
                  </button>
                </form>
              </div>
            </div>
          </section>
        )}

        {/* AI-Powered Alternative Urban Cooling Recommendations */}
        {!loading && (
          <CoolingRecommendationsSection
            lat={lat}
            lng={lng}
            radiusKm={radiusKm}
            period={period}
            placeName={placeName}
            selectedZone={selectedZone}
          />
        )}

        {/* Filter Bar + Full Ranked Table */}
        <section className="explore-panel space-y-4 p-4 lg:p-5">
          <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
            <div className="flex flex-wrap items-center gap-4 text-[12px]">
              <label className="flex items-center gap-2">
                <span className="text-[var(--ink-2)]">Min score: <strong className="text-[var(--ink)]">{minScore}</strong></span>
                <input
                  type="range"
                  min={0}
                  max={90}
                  step={5}
                  value={minScore}
                  onChange={(e) => setMinScore(Number(e.target.value))}
                  className="accent-[var(--accent)]"
                />
              </label>
              <label className="flex items-center gap-2">
                <span className="text-[var(--ink-2)]">Min ha: <strong className="text-[var(--ink)]">{minAreaHa}</strong></span>
                <input
                  type="range"
                  min={0}
                  max={5}
                  step={0.5}
                  value={minAreaHa}
                  onChange={(e) => setMinAreaHa(Number(e.target.value))}
                  className="accent-[var(--accent)]"
                />
              </label>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <input
                type="text"
                value={tableFilter}
                onChange={(e) => setTableFilter(e.target.value)}
                placeholder="Filter localities..."
                aria-label="Filter priority zones by name"
                className="inset-field h-9 rounded-[10px] px-3 text-[12px] text-[var(--ink)] outline-none placeholder:text-[var(--ink-2)]/70"
              />
              <select
                aria-label="Sort priority zones"
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as typeof sortBy)}
                className="inset-field h-9 rounded-[10px] px-2.5 text-[12px] text-[var(--ink)] outline-none"
              >
                <option value="priority_score">Sort: Priority score</option>
                <option value="trees_needed">Sort: Trees needed</option>
                <option value="plantable_ha">Sort: Plantable area (ha)</option>
                <option value="lst_celsius">Sort: Hottest LST</option>
                <option value="lowest_ndvi">Sort: Lowest NDVI</option>
              </select>
            </div>
          </div>

          {/* Phone card view (< md) */}
          <div className="grid gap-2.5 md:hidden">
            {rows.map((u, idx) => {
              const rowId = String(u.id ?? idx)
              const active = rowId === String(selectedZone?.id ?? '')
              return (
                <button
                  key={rowId}
                  type="button"
                  onClick={() => setSelectedId(rowId)}
                  className={`w-full rounded-[16px] p-3.5 text-left transition ${
                    active ? 'neu-card ring-2 ring-[var(--accent)]' : 'inset-field'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <span className="text-[10.5px] font-bold uppercase tracking-[0.08em] text-[var(--accent)]">
                        Rank #{String(u.rank ?? idx + 1)}
                      </span>
                      <div className="truncate text-[13.5px] font-semibold text-[var(--ink)]">
                        {String(u.name ?? u.id)}
                      </div>
                    </div>
                    <span className="neu-card shrink-0 rounded-[10px] px-2.5 py-1 text-[12px] font-bold tabular-nums text-[var(--heat)]">
                      {Number(u.priority_score ?? 0).toFixed(1)}
                    </span>
                  </div>
                  <div className="mt-2.5 grid grid-cols-4 gap-2 text-[11px]">
                    <div>
                      <span className="block text-[var(--ink-2)]">Plantable</span>
                      <span className="font-semibold tabular-nums">{Number(u.plantable_ha ?? 0).toFixed(2)} ha</span>
                    </div>
                    <div>
                      <span className="block text-[var(--ink-2)]">LST</span>
                      <span className="font-semibold tabular-nums">
                        {u.lst_celsius != null ? `${Number(u.lst_celsius).toFixed(1)}°C` : '--'}
                      </span>
                    </div>
                    <div>
                      <span className="block text-[var(--ink-2)]">NDVI</span>
                      <span className="font-semibold tabular-nums">
                        {u.mean_ndvi != null ? Number(u.mean_ndvi).toFixed(2) : '--'}
                      </span>
                    </div>
                    <div>
                      <span className="block text-[var(--ink-2)]">Trees</span>
                      <span className="font-semibold tabular-nums text-[var(--accent)]">
                        {u.trees_needed != null ? Number(u.trees_needed).toLocaleString() : '--'}
                      </span>
                    </div>
                  </div>
                </button>
              )
            })}
          </div>

          <div className="hidden overflow-x-auto md:block">
            <table className="w-full text-left text-[12px]">
              <thead>
                <tr className="border-b border-[var(--line)] text-[11px] uppercase tracking-[0.06em] text-[var(--ink-2)]">
                  <th className="py-2.5 pr-3">Rank</th>
                  <th className="py-2.5 pr-3">Locality / H3 Cell</th>
                  <th className="py-2.5 pr-3">Score</th>
                  <th className="py-2.5 pr-3">Plantable (ha)</th>
                  <th className="py-2.5 pr-3">LST (°C)</th>
                  <th className="py-2.5 pr-3">NDVI</th>
                  <th className="py-2.5 pr-3">Trees (est.)</th>
                  <th className="py-2.5 pr-3">Est. Cooling</th>
                  <th className="py-2.5">Rationale</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((u, idx) => {
                  const rowId = String(u.id ?? idx)
                  const active = rowId === String(selectedZone?.id ?? '')
                  return (
                    <tr
                      key={rowId}
                      onClick={() => setSelectedId(rowId)}
                      className={`cursor-pointer border-b border-[var(--line)]/50 transition-colors ${
                        active ? 'bg-[var(--accent)]/12' : 'hover:bg-[var(--surface-2)]'
                      }`}
                    >
                      <td className="py-2.5 pr-3 font-bold text-[var(--ink)]">#{String(u.rank ?? idx + 1)}</td>
                      <td className="py-2.5 pr-3 font-medium text-[var(--ink)]">{String(u.name ?? u.id)}</td>
                      <td className="py-2.5 pr-3 tabular-nums font-bold text-[var(--accent)]">
                        {Number(u.priority_score ?? 0).toFixed(1)}
                      </td>
                      <td className="py-2.5 pr-3 tabular-nums">{Number(u.plantable_ha ?? 0).toFixed(2)}</td>
                      <td className="py-2.5 pr-3 tabular-nums">
                        {u.lst_celsius != null ? Number(u.lst_celsius).toFixed(1) : '--'}
                      </td>
                      <td className="py-2.5 pr-3 tabular-nums">
                        {u.mean_ndvi != null ? Number(u.mean_ndvi).toFixed(2) : '--'}
                      </td>
                      <td className="py-2.5 pr-3 tabular-nums">
                        {u.trees_needed != null ? Number(u.trees_needed).toLocaleString() : '--'}
                      </td>
                      <td className="py-2.5 pr-3 text-[11px] text-[var(--ink-2)]">
                        {u.expected_cooling_c != null ? `~${Number(u.expected_cooling_c).toFixed(1)} °C` : 'Insufficient R²'}
                      </td>
                      <td className="max-w-xs py-2.5 text-[11px] text-[var(--ink-2)]">
                        {String(u.plantation_reasoning ?? '')}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </section>

        {/* Source verification provenance */}
        <VerifySourcesCard
          lat={lat}
          lng={lng}
          radiusKm={radiusKm}
          period={period}
          placeName={placeName}
          imageDates={
            summary?.meta?.image_dates && !Array.isArray(summary.meta.image_dates)
              ? summary.meta.image_dates
              : null
          }
          sceneCount={summary?.meta?.scene_count ?? null}
          satellites={summary?.meta?.satellites}
        />
      </main>
    </div>
  )
}

function round2(n: number): number {
  return Math.round(n * 100) / 100
}
