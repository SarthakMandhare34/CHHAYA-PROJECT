import { useState } from 'react'
import { Activity, CloudOff, Droplets, Thermometer, Wind } from 'lucide-react'
import type { PointHoverResult, PointHoverWard, PointWeatherData, TileMetricsResponse } from '../../services/chhayaApi'

export interface HoverCardState {
  status: 'idle' | 'loading' | 'ready' | 'error'
  x: number
  y: number
  lat: number
  lng: number
  isTouch: boolean
  isKeyboard: boolean
  data: PointHoverResult | null
  hoveredWard: PointHoverWard | null
  weather: PointWeatherData | null
  weatherLoading: boolean
}

export function formatImageDate(iso?: string | null): string {
  if (!iso) return 'Latest composite'
  const dt = new Date(iso.length <= 10 ? `${iso}T00:00:00Z` : iso)
  if (Number.isNaN(dt.getTime())) return iso
  return dt.toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  })
}

function formatFetchTime(iso?: string): string {
  if (!iso) return ''
  const dt = new Date(iso)
  if (Number.isNaN(dt.getTime())) return ''
  return dt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })
}

export function formatHoverLiveText(state: HoverCardState, fallbackArea: string): string {
  if (state.status === 'idle') return ''
  if (state.status === 'loading') {
    return `Loading satellite reading near ${state.hoveredWard?.name ?? fallbackArea}`
  }
  if (state.status === 'error' || !state.data) {
    return 'Satellite reading unavailable at this location.'
  }
  const d = state.data
  const ward = d.ward ?? state.hoveredWard
  const area = ward?.name ?? fallbackArea
  if (d.no_data) {
    const reason = d.no_data_reason === 'water' ? 'Water surface' : 'Cloud-masked pixel'
    return `${area}. No clear reading here (${reason}).`
  }
  const parts = [
    `Latest satellite reading for ${area}`,
    `NDVI ${d.ndvi !== null ? d.ndvi.toFixed(2) : 'unavailable'} (${d.ndvi_class ?? 'Unavailable'})`,
  ]
  if (d.lst_celsius !== null && d.lst_celsius !== undefined) {
    parts.push(`Surface temperature ${d.lst_celsius.toFixed(1)}°C`)
  }
  if (d.land_cover) {
    parts.push(`Land cover: ${d.land_cover}`)
  }
  if (ward?.mean_ndvi !== null && ward?.mean_ndvi !== undefined && ward?.rank !== null && ward?.rank !== undefined) {
    parts.push(`Unit mean NDVI ${ward.mean_ndvi.toFixed(2)}, rank ${ward.rank} of ${ward.total_units ?? '—'}`)
  }
  if (state.weather && state.weather.air_temp_celsius !== null) {
    parts.push(`Live weather ${state.weather.air_temp_celsius}°C`)
  }
  return parts.join('. ')
}

function confidenceBadgeStyle(conf: string): string {
  const c = conf.toLowerCase()
  if (c === 'high') return 'border-[var(--accent)]/40 bg-[var(--accent)]/12 text-[var(--accent)]'
  if (c === 'medium') return 'border-amber-500/40 bg-amber-500/12 text-amber-700 dark:text-amber-300'
  return 'border-[var(--line)] bg-[var(--surface-2)] text-[var(--ink-2)]'
}

export function HoverInspectorCard({
  state,
  containerWidth,
  containerHeight,
  fallbackArea,
  onClose,
  onRequestWeather,
  onSelectLocation,
  onCardMouseEnter,
  onCardMouseLeave,
}: {
  state: HoverCardState
  containerWidth: number
  containerHeight: number
  fallbackArea: string
  onClose?: () => void
  onRequestWeather?: (lat: number, lng: number) => void
  onSelectLocation?: (lat: number, lng: number, name?: string | null) => void
  onCardMouseEnter?: () => void
  onCardMouseLeave?: () => void
}) {
  if (state.status === 'idle') return null

  const cardWidth = 264
  const cardHeightEstimate = 230
  const offset = 16
  // Reserve right sidebar width on desktop so card stays in the open map area
  const maxRightX = containerWidth >= 1024 ? Math.max(cardWidth + 24, containerWidth - 368) : containerWidth
  const left = Math.max(
    12,
    Math.min(
      maxRightX - cardWidth - 12,
      state.x + offset + cardWidth > maxRightX ? state.x - cardWidth - offset : state.x + offset,
    ),
  )
  const top = Math.max(
    12,
    Math.min(
      containerHeight - cardHeightEstimate - 12,
      state.y + offset + cardHeightEstimate > containerHeight ? state.y - cardHeightEstimate - offset : state.y + offset,
    ),
  )

  const data = state.data
  const ward = data?.ward ?? state.hoveredWard
  const areaName = ward?.name ?? fallbackArea
  // secondary_label = real distance/direction line; fall back to old fields if absent
  const secondaryLine = ward?.secondary_label
    ?? (ward?.distance_km !== undefined && ward?.direction
        ? `${ward.distance_km.toFixed(1)} km ${ward.direction}`
        : null)
  const dateLabel = formatImageDate(data?.image_date ?? data?.image_dates?.end)
  const satLabel = data?.satellite ?? 'Sentinel-2'

  const posStyle = state.isTouch
    ? undefined
    : {
        left: `${left}px`,
        top: `${top}px`,
        width: `${cardWidth}px`,
      }

  return (
    <div
      role="status"
      aria-label="Map pixel satellite inspector"
      style={posStyle}
      onMouseEnter={onCardMouseEnter}
      onMouseLeave={onCardMouseLeave}
      className={`font-ibm pointer-events-auto z-30 rounded-[16px] border border-[var(--line)] bg-[var(--surface)]/96 p-3 text-[12px] text-[var(--ink)] shadow-[0_12px_32px_-8px_rgba(16,40,42,0.28)] backdrop-blur-sm ${
        state.isTouch
          ? 'fixed inset-x-3 bottom-[274px] mx-auto max-w-sm md:hidden'
          : 'absolute'
      }`}
    >
      {/* Header */}
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-[10px] font-semibold uppercase tracking-[0.09em] text-[var(--ink-2)]">
            Latest satellite reading
          </p>
          <p className="font-fraunces truncate text-[15px] font-semibold leading-snug text-[var(--ink)]">
            {areaName}
          </p>
          {secondaryLine && (
            <p className="truncate text-[10px] text-[var(--ink-2)]">{secondaryLine}</p>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {data?.confidence && (
            <span
              className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold capitalize ${confidenceBadgeStyle(data.confidence)}`}
            >
              {data.confidence}
            </span>
          )}
          {state.isTouch && onClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Close reading"
              className="pointer-events-auto rounded-md px-1 text-[14px] text-[var(--ink-2)] hover:text-[var(--ink)]"
            >
              ×
            </button>
          )}
        </div>
      </div>

      {/* Loading skeleton */}
      {state.status === 'loading' && (
        <div className="mt-2.5 space-y-2">
          <div className="h-4 w-3/4 animate-pulse rounded bg-[var(--surface-2)]" />
          <div className="h-3 w-1/2 animate-pulse rounded bg-[var(--surface-2)]" />
          <div className="h-3 w-2/3 animate-pulse rounded bg-[var(--surface-2)]" />
        </div>
      )}

      {/* Error state */}
      {state.status === 'error' && (
        <div className="mt-2 flex items-center gap-2 rounded-[10px] border border-[var(--line)] bg-[var(--surface-2)] px-2.5 py-2 text-[11px] text-[var(--ink-2)]">
          <CloudOff size={14} className="shrink-0 text-[var(--heat)]" />
          <span>Unavailable</span>
        </div>
      )}

      {/* Ready state */}
      {state.status === 'ready' && data && (
        <div className="mt-2 space-y-2">
          {data.no_data ? (
            <div className="rounded-[10px] border border-[var(--line)] bg-[var(--surface-2)] px-2.5 py-2">
              <div className="flex items-center gap-1.5 font-semibold text-[var(--ink)]">
                <span
                  className="inline-block h-2.5 w-2.5 rounded-sm border border-[var(--line)]"
                  style={{ backgroundColor: data.ndvi_color || '#6E4B2A' }}
                  aria-hidden="true"
                />
                <span>No clear reading here</span>
              </div>
              <p className="mt-0.5 text-[11px] text-[var(--ink-2)]">
                {data.no_data_reason === 'water'
                  ? 'Water surface (masked from vegetation index)'
                  : 'Cloud-masked or missing satellite pixel'}
                {data.land_cover ? ` · ${data.land_cover}` : ''}
              </p>
            </div>
          ) : (
            <div className="space-y-1.5">
              {/* NDVI + swatch + class label */}
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 font-medium text-[var(--ink)]">
                  <span
                    className="inline-block h-3 w-3 rounded-[4px] border border-[var(--line)]"
                    style={{ backgroundColor: data.ndvi_color || '#2E8B57' }}
                    aria-hidden="true"
                  />
                  <span>NDVI {data.ndvi !== null ? data.ndvi.toFixed(2) : '—'}</span>
                </span>
                <span className="rounded-md bg-[var(--surface-2)] px-1.5 py-0.5 text-[11px] font-semibold text-[var(--ink)]">
                  {data.ndvi_class ?? 'Unavailable'}
                </span>
              </div>

              {/* Surface temperature + Land cover */}
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-[var(--ink-2)]">
                {data.lst_celsius !== null && data.lst_celsius !== undefined && (
                  <span className="inline-flex items-center gap-1 font-semibold text-[var(--heat)]">
                    <Thermometer size={12} aria-hidden="true" />
                    {data.lst_celsius.toFixed(1)}°C surface
                  </span>
                )}
                {data.land_cover && (
                  <span className="truncate text-[var(--ink-2)]">Cover: {data.land_cover}</span>
                )}
              </div>
            </div>
          )}

          {/* Satellite & acquisition date — separate NDVI (Sentinel-2) from LST (Landsat) when available */}
          <div className="text-[10px] text-[var(--ink-2)]">
            {data.lst_image_date && data.lst_image_date !== (data.image_date ?? data.image_dates?.end) ? (
              <div className="space-y-0.5">
                <div className="flex items-center justify-between">
                  <span className="text-[var(--accent)]">NDVI · Sentinel-2</span>
                  <span className="tabular-nums">{dateLabel}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-[var(--heat)]">LST · Landsat</span>
                  <span className="tabular-nums">{formatImageDate(data.lst_image_date)}</span>
                </div>
              </div>
            ) : (
              <div className="flex items-center justify-between">
                <span>{satLabel} · {dateLabel}</span>
                {data.source_mode === 'cog_titiler' && (
                  <span className="text-[var(--accent)]">COG</span>
                )}
              </div>
            )}
          </div>

          {/* Hovered ward / H3 unit summary */}
          {ward && (
            <div className="border-t border-[var(--line)] pt-1.5 text-[11px] text-[var(--ink-2)]">
              <div className="flex items-center justify-between gap-2 font-medium text-[var(--ink)]">
                <span className="truncate">{ward.name}</span>
                {ward.rank !== null && ward.rank !== undefined && (
                  <span className="shrink-0 tabular-nums text-[10px] text-[var(--ink-2)]">
                    Rank #{ward.rank}
                    {ward.total_units ? `/${ward.total_units}` : ''}
                  </span>
                )}
              </div>
              <div className="mt-0.5 flex flex-wrap items-center gap-x-2.5 text-[10px] tabular-nums">
                {/* secondary_label = distance + direction from focus (always present when real name shown) */}
                {ward.secondary_label ? (
                  <span className="text-[var(--ink-2)]">{ward.secondary_label}</span>
                ) : (
                  ward.distance_km !== undefined && ward.direction && (
                    <span>{ward.distance_km.toFixed(1)} km {ward.direction}</span>
                  )
                )}
                {ward.mean_ndvi !== null && ward.mean_ndvi !== undefined && (
                  <span>Mean NDVI {ward.mean_ndvi.toFixed(2)}</span>
                )}
                {ward.tree_cover_pct !== null && ward.tree_cover_pct !== undefined && (
                  <span>Tree cover {ward.tree_cover_pct}%</span>
                )}
              </div>
            </div>
          )}

          {/* Live weather on click OR prompt + Set as selected location */}
          <div className="space-y-1.5 border-t border-[var(--line)] pt-1.5 text-[11px]">
            {state.weatherLoading ? (
              <span className="text-[var(--ink-2)]">Fetching live weather…</span>
            ) : state.weather && state.weather.air_temp_celsius !== null ? (
              <div className="space-y-0.5">
                <div className="flex items-center justify-between text-[10px] font-semibold uppercase tracking-[0.06em] text-[var(--accent)]">
                  <span>Live now</span>
                  {state.weather.fetched_at && (
                    <span className="font-normal text-[var(--ink-2)]">
                      {formatFetchTime(state.weather.fetched_at)}
                    </span>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-x-2.5 text-[11px] text-[var(--ink)]">
                  <span>{state.weather.air_temp_celsius}°C air</span>
                  {state.weather.humidity_pct !== null && (
                    <span className="inline-flex items-center gap-0.5 text-[var(--ink-2)]">
                      <Droplets size={11} aria-hidden="true" />
                      {state.weather.humidity_pct}%
                    </span>
                  )}
                  {state.weather.aqi !== null && (
                    <span className="inline-flex items-center gap-0.5 text-[var(--ink-2)]">
                      <Wind size={11} aria-hidden="true" />
                      AQI {state.weather.aqi}
                    </span>
                  )}
                </div>
              </div>
            ) : (
              <button
                type="button"
                onClick={(ev) => {
                  ev.stopPropagation()
                  onRequestWeather?.(state.lat, state.lng)
                }}
                className="block cursor-pointer text-left text-[11px] font-semibold text-[var(--accent)] hover:underline"
              >
                {state.isKeyboard ? 'Press Enter for live weather' : 'Click for live weather'}
              </button>
            )}
            {onSelectLocation && (
              <button
                type="button"
                onClick={(ev) => {
                  ev.stopPropagation()
                  onSelectLocation(state.lat, state.lng, ward?.name ?? null)
                }}
                className="w-full cursor-pointer rounded-[8px] bg-[var(--accent)]/12 px-2 py-1 text-center text-[11px] font-semibold text-[var(--accent)] hover:bg-[var(--accent)]/20"
              >
                📍 Set as selected location
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  )
}

export interface ClientPerfStats {
  sourceMode: string
  tileSize: number
  sourceBuilds: number
  lastBatchMs: number | null
  tileTimingsMs: number[]
  clientCacheHits: number
  hoverCacheSize: number
  lastHoverMs: number | null
}

function pct(arr: number[], q: number): number {
  if (arr.length === 0) return 0
  const s = [...arr].sort((a, b) => a - b)
  return Math.round(s[Math.min(s.length - 1, Math.floor((s.length - 1) * q))])
}

export function DevPerfPanel({
  clientStats,
  backendMetrics,
}: {
  clientStats: ClientPerfStats
  backendMetrics: TileMetricsResponse | null
}) {
  const [open, setOpen] = useState(false)
  // Only visible when ?debug=1 is in the URL
  const isDebug = typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('debug') === '1'
  if (!isDebug) return null

  const p50Client = pct(clientStats.tileTimingsMs, 0.5)
  const p95Client = pct(clientStats.tileTimingsMs, 0.95)

  return (
    <div className="font-ibm absolute bottom-6 left-4 z-20 hidden md:left-[376px] md:block">
      {!open ? (
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="explore-focus inline-flex items-center gap-1.5 rounded-full border border-[var(--line)] bg-[var(--surface)]/92 px-3 py-1.5 text-[11px] font-medium text-[var(--ink)] shadow-sm backdrop-blur-sm hover:bg-[var(--surface-2)]"
        >
          <Activity size={13} className="text-[var(--accent)]" />
          <span>
            Dev perf · {clientStats.sourceMode === 'cog_titiler' ? `COG ${clientStats.tileSize}px` : 'GEE proxy'}
            {backendMetrics ? ` · ${backendMetrics.hit_rate_pct}% cache` : ''}
          </span>
        </button>
      ) : (
        <div className="explore-panel w-72 space-y-1.5 p-3 text-[11px] text-[var(--ink)]">
          <div className="flex items-center justify-between">
            <span className="inline-flex items-center gap-1.5 font-semibold">
              <Activity size={13} className="text-[var(--accent)]" />
              Raster &amp; Hover Telemetry
            </span>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="text-[var(--ink-2)] hover:text-[var(--ink)]"
            >
              Hide
            </button>
          </div>
          <div className="grid grid-cols-2 gap-x-2 gap-y-1 text-[10px] text-[var(--ink-2)]">
            <span>Mode: <strong className="text-[var(--ink)]">{clientStats.sourceMode} ({clientStats.tileSize}px)</strong></span>
            <span>Source builds: <strong className="text-[var(--ink)]">{clientStats.sourceBuilds}</strong></span>
            <span>Client tile p50/p95: <strong className="text-[var(--ink)]">{p50Client}/{p95Client} ms</strong></span>
            <span>Last batch: <strong className="text-[var(--ink)]">{clientStats.lastBatchMs ?? '—'} ms</strong></span>
            <span>Hover cache: <strong className="text-[var(--ink)]">{clientStats.hoverCacheSize}/200</strong></span>
            <span>Last hover: <strong className="text-[var(--ink)]">{clientStats.lastHoverMs ?? '—'} ms</strong></span>
          </div>
          {backendMetrics && (
            <div className="border-t border-[var(--line)] pt-1.5 text-[10px] text-[var(--ink-2)]">
              <div>
                Backend hit rate: <strong className="text-[var(--accent)]">{backendMetrics.hit_rate_pct}%</strong>{' '}
                (mem {backendMetrics.mem_hits} · disk {backendMetrics.disk_hits} · 304 {backendMetrics.not_modified})
              </div>
              <div>
                Server p50/p95: <strong className="text-[var(--ink)]">{backendMetrics.p50_ms}/{backendMetrics.p95_ms} ms</strong>{' '}
                · GEE saved: <strong className="text-[var(--ink)]">{backendMetrics.gee_calls_saved}</strong>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
