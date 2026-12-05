import type {
  GeoJsonPolygon,
  RadiusKm,
  ResponseMeta,
  Season,
  UnitsGeoJSON,
} from '../data/exploreData'

const API_BASE = (import.meta.env.VITE_API_URL as string | undefined)?.replace(/\/$/, '') || ''

export interface SearchLocationResult {
  name: string
  display_name: string
  lon: number
  lat: number
  provider?: string
}

export async function searchLocations(
  query: string,
  signal?: AbortSignal,
): Promise<SearchLocationResult[]> {
  const q = query.trim()
  if (q.length < 2) return []

  try {
    const res = await fetch(`${API_BASE}/api/v1/search?q=${encodeURIComponent(q)}`, { signal })
    if (res.ok) {
      const data = (await res.json()) as { results?: SearchLocationResult[] }
      if (data.results) return data.results
    }
  } catch (err) {
    if ((err as Error).name === 'AbortError') throw err
  }

  // Worldwide Nominatim fallback (no country restriction)
  try {
    const res = await fetch(
      `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(q)}&format=json&addressdetails=1&limit=5`,
      { signal },
    )
    if (!res.ok) return []
    const items = (await res.json()) as Array<{ display_name: string; lon: string; lat: string }>
    return items.map((item) => ({
      name: item.display_name.split(',')[0].trim(),
      display_name: item.display_name,
      lon: Number(item.lon),
      lat: Number(item.lat),
      provider: 'nominatim',
    }))
  } catch {
    return []
  }
}

export async function reverseGeocode(lat: number, lon: number, signal?: AbortSignal): Promise<string | null> {
  try {
    const res = await fetch(
      `https://nominatim.openstreetmap.org/reverse?lat=${lat}&lon=${lon}&format=json&zoom=14`,
      { signal },
    )
    if (!res.ok) return null
    const data = (await res.json()) as {
      address?: { suburb?: string; neighbourhood?: string; road?: string; city_district?: string; city?: string; town?: string; state?: string }
      display_name?: string
    }
    const addr = data.address
    if (!addr) return data.display_name?.split(',')[0] ?? null
    return addr.suburb || addr.neighbourhood || addr.road || addr.city_district || addr.city || addr.town || addr.state || null
  } catch (err) {
    if ((err as Error).name === 'AbortError') throw err
    return null
  }
}

export interface LocalSummaryData {
  meta: ResponseMeta
  lat: number
  lng: number
  radius_km: number
  name: string | null
  suburb_name?: string | null
  cache_key: string
  h3_res: number
  periods: string[]
  ndvi_mean: number | null
  ndvi_min?: number | null
  ndvi_max?: number | null
  tree_cover_pct: number | null
  bare_or_built_pct?: number | null
  tree_cover_goal_pct: number
  lst_mean: number | null
  lst_min?: number | null
  lst_p90?: number | null
  lst_max?: number | null
  water_dominated?: boolean
  water_fraction?: number | null
  notice?: string | null
  hotspot_share: number | null
  health_score: number | null
  health_components: Record<string, number>
  vs_surroundings: {
    ring_radius_km?: number
    ndvi_delta?: number | null
    lst_delta?: number | null
    note?: string
  }
  units_count: number
  monsoon_notice?: string | null
}

export interface LocalHotspotsData {
  meta: ResponseMeta
  items: Array<Record<string, unknown>>
  note?: string | null
}

export interface LocalPriorityZonesData {
  meta: ResponseMeta
  total: number
  items: Array<Record<string, unknown>>
  note?: string | null
}

export interface LocalCorrelationData {
  meta: ResponseMeta
  points: Array<Record<string, unknown>>
  trend?: Record<string, unknown> | null
  r?: number | null
  r_squared?: number | null
  note?: string | null
}

export interface CityTrendResponse {
  meta?: ResponseMeta
  available: boolean
  note?: string | null
  points: { month: string; ndvi: number; temp: number }[]
}

export async function fetchLocalSummary(
  lat: number,
  lng: number,
  radiusKm: RadiusKm,
  period: string,
  name?: string | null,
  signal?: AbortSignal,
): Promise<LocalSummaryData | null> {
  const params = new URLSearchParams({
    lat: lat.toFixed(4),
    lng: lng.toFixed(4),
    r: String(radiusKm),
    period: period.toLowerCase(),
  })
  if (name) params.set('name', name)
  const res = await fetch(`${API_BASE}/api/v1/local/summary?${params.toString()}`, { signal })
  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as { detail?: { message?: string } | string }
    const msg = typeof err.detail === 'string' ? err.detail : err.detail?.message
    throw new Error(msg || `Failed to load summary (${res.status})`)
  }
  return (await res.json()) as LocalSummaryData
}

export async function fetchLocalUnits(
  lat: number,
  lng: number,
  radiusKm: RadiusKm,
  period: string,
  name?: string | null,
  signal?: AbortSignal,
  lang?: string,
): Promise<UnitsGeoJSON> {
  const params = new URLSearchParams({
    lat: lat.toFixed(4),
    lng: lng.toFixed(4),
    r: String(radiusKm),
    period: period.toLowerCase(),
  })
  if (name) params.set('name', name)
  if (lang && lang !== 'en') params.set('lang', lang)
  const res = await fetch(`${API_BASE}/api/v1/local/units?${params.toString()}`, { signal })
  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as { detail?: { message?: string } | string }
    const msg = typeof err.detail === 'string' ? err.detail : err.detail?.message
    throw new Error(msg || `Failed to load H3 units (${res.status})`)
  }
  return (await res.json()) as UnitsGeoJSON
}

export async function fetchLocalHotspots(
  lat: number,
  lng: number,
  radiusKm: RadiusKm,
  period: string,
  signal?: AbortSignal,
): Promise<LocalHotspotsData | null> {
  try {
    const res = await fetch(
      `${API_BASE}/api/v1/local/hotspots?lat=${lat.toFixed(4)}&lng=${lng.toFixed(4)}&r=${radiusKm}&period=${encodeURIComponent(period.toLowerCase())}&limit=5`,
      { signal },
    )
    if (!res.ok) return null
    return (await res.json()) as LocalHotspotsData
  } catch (err) {
    if ((err as Error).name === 'AbortError') throw err
    return null
  }
}

export interface PriorityZoneGeoJSON {
  type: 'FeatureCollection'
  features: Array<{
    type: 'Feature'
    geometry: GeoJsonPolygon
    properties: {
      id: string
      name?: string | null
      distance_km?: number | null
      direction?: string | null
      rank?: number | null
      priority_score?: number | null
      plantable_ha?: number | null
      lst_celsius?: number | null
      mean_ndvi?: number | null
      tree_cover_pct?: number | null
      trees_needed?: number | null
      expected_cooling_c?: number | null
      population?: number | null
      vulnerable_sites?: number | null
      plantation_reasoning?: string | null
      cooling_note?: string | null
      [key: string]: unknown
    }
  }>
  meta?: LocalPriorityZonesData['meta']
}

export async function fetchLocalPriorityZones(
  lat: number,
  lng: number,
  radiusKm: RadiusKm,
  period: string,
  signal?: AbortSignal,
  limit = 5,
): Promise<LocalPriorityZonesData | null> {
  try {
    const res = await fetch(
      `${API_BASE}/api/v1/local/priority-zones?lat=${lat.toFixed(4)}&lng=${lng.toFixed(4)}&r=${radiusKm}&period=${encodeURIComponent(period.toLowerCase())}&limit=${limit}`,
      { signal },
    )
    if (!res.ok) return null
    return (await res.json()) as LocalPriorityZonesData
  } catch (err) {
    if ((err as Error).name === 'AbortError') throw err
    return null
  }
}

export async function fetchLocalPriorityGeoJSON(
  lat: number,
  lng: number,
  radiusKm: RadiusKm,
  period: string,
  signal?: AbortSignal,
  limit = 200,
): Promise<PriorityZoneGeoJSON | null> {
  try {
    const res = await fetch(
      `${API_BASE}/api/v1/local/priority-zones?lat=${lat.toFixed(4)}&lng=${lng.toFixed(4)}&r=${radiusKm}&period=${encodeURIComponent(period.toLowerCase())}&limit=${limit}&format=geojson`,
      { signal },
    )
    if (!res.ok) return null
    return (await res.json()) as PriorityZoneGeoJSON
  } catch (err) {
    if ((err as Error).name === 'AbortError') throw err
    return null
  }
}

export interface PriorityZoneExplanation {
  headline: string
  why_selected: string
  key_drivers: Array<{ factor: string; metric: string; impact: string }>
  action_plan: string[]
  recommended_species: Array<{ common: string; scientific: string; benefit: string }>
  model_used: string
  ai_generated: boolean
}

export async function explainPriorityZone(
  zone: Record<string, unknown>,
  areaContext: Record<string, unknown>,
  signal?: AbortSignal,
): Promise<PriorityZoneExplanation | null> {
  try {
    const res = await fetch(`${API_BASE}/api/v1/local/priority-zones/explain`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ zone, area_context: areaContext }),
      signal,
    })
    if (!res.ok) return null
    return (await res.json()) as PriorityZoneExplanation
  } catch (err) {
    if ((err as Error).name === 'AbortError') throw err
    return null
  }
}

export async function askPriorityZoneQuestion(
  question: string,
  zone: Record<string, unknown>,
  areaContext: Record<string, unknown>,
  history: Array<{ role: 'user' | 'assistant'; content: string }> = [],
  signal?: AbortSignal,
): Promise<{ answer: string; model_used: string; ai_generated: boolean } | null> {
  const res = await fetch(`${API_BASE}/api/v1/local/priority-zones/ask`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ question, zone, area_context: areaContext, history }),
    signal,
  })
  if (!res.ok) return null
  return (await res.json()) as { answer: string; model_used: string; ai_generated: boolean }
}

export async function fetchLocalCorrelation(
  lat: number,
  lng: number,
  radiusKm: RadiusKm,
  period: string,
  signal?: AbortSignal,
): Promise<LocalCorrelationData | null> {
  try {
    const res = await fetch(
      `${API_BASE}/api/v1/local/correlation?lat=${lat.toFixed(4)}&lng=${lng.toFixed(4)}&r=${radiusKm}&period=${encodeURIComponent(period.toLowerCase())}`,
      { signal },
    )
    if (!res.ok) return null
    return (await res.json()) as LocalCorrelationData
  } catch (err) {
    if ((err as Error).name === 'AbortError') throw err
    return null
  }
}

export async function fetchLocalTrend(
  lat: number,
  lng: number,
  radiusKm: RadiusKm,
  period: string,
  signal?: AbortSignal,
): Promise<CityTrendResponse | null> {
  try {
    const res = await fetch(
      `${API_BASE}/api/v1/local/trend?lat=${lat.toFixed(4)}&lng=${lng.toFixed(4)}&r=${radiusKm}&period=${encodeURIComponent(period.toLowerCase())}&months=12`,
      { signal },
    )
    if (!res.ok) return null
    return (await res.json()) as CityTrendResponse
  } catch (err) {
    if ((err as Error).name === 'AbortError') throw err
    return null
  }
}

export interface PointWeatherData {
  air_temp_celsius: number | null
  humidity_pct: number | null
  aqi: number | null
  fetched_at?: string
  cell_key?: string
  cached?: boolean
}

const WEATHER_CACHE_TTL_MS = 15 * 60 * 1000
const _weatherCellCache = new Map<string, { data: PointWeatherData; expiresAt: number }>()
const _weatherInflight = new Map<string, Promise<PointWeatherData | null>>()

export function getWeatherCellKey(lat: number, lon: number): string {
  const iy = Math.round(lat / 0.009)
  const latQ = iy * 0.009
  const lonStep = 0.009 / Math.max(0.2, Math.cos((latQ * Math.PI) / 180))
  const ix = Math.round(lon / lonStep)
  return `${iy}:${ix}`
}

export async function fetchPointWeather(lat: number, lon: number, signal?: AbortSignal): Promise<PointWeatherData | null> {
  const cellKey = getWeatherCellKey(lat, lon)
  const now = Date.now()
  const hit = _weatherCellCache.get(cellKey)
  if (hit && hit.expiresAt > now) {
    return { ...hit.data, cached: true }
  }

  const inflight = _weatherInflight.get(cellKey)
  if (inflight) return inflight

  const reqPromise = (async (): Promise<PointWeatherData | null> => {
    try {
      try {
        const bRes = await fetch(`${API_BASE}/api/v1/local/weather?lat=${lat}&lng=${lon}`, { signal })
        if (bRes.ok) {
          const bData = (await bRes.json()) as PointWeatherData
          const hasAnyWeather =
            bData.air_temp_celsius != null || bData.humidity_pct != null || bData.aqi != null
          if (hasAnyWeather) {
            const normalized: PointWeatherData = {
              air_temp_celsius: bData.air_temp_celsius ?? null,
              humidity_pct: bData.humidity_pct ?? null,
              aqi: bData.aqi ?? null,
              fetched_at: bData.fetched_at || new Date().toISOString(),
              cell_key: bData.cell_key || cellKey,
              cached: Boolean(bData.cached),
            }
            _weatherCellCache.set(cellKey, { data: normalized, expiresAt: Date.now() + WEATHER_CACHE_TTL_MS })
            return normalized
          }
        }
      } catch (err) {
        if ((err as Error).name === 'AbortError') throw err
      }

      const [mRes, aRes] = await Promise.all([
        fetch(`https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&current=temperature_2m,relative_humidity_2m`, { signal }),
        fetch(`https://air-quality-api.open-meteo.com/v1/air-quality?latitude=${lat}&longitude=${lon}&current=us_aqi`, { signal }),
      ])
      if (!mRes.ok) return null
      const mData = (await mRes.json()) as { current?: { temperature_2m?: number; relative_humidity_2m?: number } }
      const aData = aRes.ok ? ((await aRes.json()) as { current?: { us_aqi?: number } }) : {}
      const result: PointWeatherData = {
        air_temp_celsius: mData.current?.temperature_2m ?? null,
        humidity_pct: mData.current?.relative_humidity_2m ?? null,
        aqi: aData.current?.us_aqi ?? null,
        fetched_at: new Date().toISOString(),
        cell_key: cellKey,
        cached: false,
      }
      _weatherCellCache.set(cellKey, { data: result, expiresAt: Date.now() + WEATHER_CACHE_TTL_MS })
      return result
    } catch (err) {
      if ((err as Error).name === 'AbortError') throw err
      return null
    } finally {
      _weatherInflight.delete(cellKey)
    }
  })()

  _weatherInflight.set(cellKey, reqPromise)
  return reqPromise
}

export interface PointHoverWard {
  id: string
  city?: string
  name: string
  name_source?: 'polygon' | 'place' | 'landmark' | 'road' | 'fallback' | null
  secondary_label?: string | null
  mean_ndvi?: number | null
  lst_celsius?: number | null
  tree_cover_pct?: number | null
  priority_score?: number | null
  rank?: number | null
  total_units?: number
  unit_type?: string
  distance_km?: number
  direction?: string
}

export interface PointHoverResult {
  lat: number
  lng: number
  ndvi: number | null
  ndvi_class?: string
  ndvi_color?: string
  lst_celsius?: number | null
  lst_source?: string | null
  land_cover?: string | null
  satellite?: string
  image_date?: string | null
  lst_image_date?: string | null
  image_dates?: { start?: string; end?: string }
  confidence: string
  no_data?: boolean
  no_data_reason?: 'water' | 'cloud_masked' | null
  ward?: PointHoverWard | null
  source_mode?: string
  cached?: boolean
  client_cached?: boolean
  latency_ms?: number
}

const HOVER_CACHE_MAX = 200
const _hoverPointCache = new Map<string, PointHoverResult>()

export function hoverGridKey(lat: number, lng: number, period: string): string {
  const iy = Math.round(lat / 0.00027)
  const latQ = iy * 0.00027
  const lonStep = 0.00027 / Math.max(0.2, Math.cos((latQ * Math.PI) / 180))
  const ix = Math.round(lng / lonStep)
  return `${iy}:${ix}:${period.toLowerCase()}`
}

export function getHoverCacheSize(): number {
  return _hoverPointCache.size
}

export async function inspectHoverPoint(
  lat: number,
  lng: number,
  period: Season,
  signal?: AbortSignal,
): Promise<PointHoverResult> {
  const key = hoverGridKey(lat, lng, period)
  const hit = _hoverPointCache.get(key)
  if (hit) {
    _hoverPointCache.delete(key)
    _hoverPointCache.set(key, hit)
    return { ...hit, lat, lng, client_cached: true }
  }
  const params = new URLSearchParams({
    lat: lat.toFixed(6),
    lng: lng.toFixed(6),
    layers: 'ndvi,lst',
    period: period.toLowerCase(),
  })
  const url = `${API_BASE}/api/v1/local/point?${params.toString()}`

  let lastErr: unknown = null
  for (let attempt = 0; attempt < 2; attempt += 1) {
    if (signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError')
    }
    try {
      const res = await fetch(url, { signal })
      if (!res.ok) {
        lastErr = new Error(`HTTP ${res.status}`)
        continue
      }
      const data = (await res.json()) as PointHoverResult
      _hoverPointCache.set(key, data)
      if (_hoverPointCache.size > HOVER_CACHE_MAX) {
        const oldestKey = _hoverPointCache.keys().next().value
        if (oldestKey !== undefined) _hoverPointCache.delete(oldestKey)
      }
      return data
    } catch (err) {
      if ((err as Error).name === 'AbortError') throw err
      lastErr = err
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error('Unavailable')
}

export interface AnalyzeAreaResponse {
  measured: {
    aoi_hash: string
    area_ha: number
    ndvi: { mean: number; min: number; max: number }
    lst: { mean: number; max: number; buffer_mean: number; diff_vs_buffer: number }
    tree_cover_pct: number
    tree_goal_gap_pct: number
    planting_potential: {
      area_ha?: number
      plantable_area_ha?: number
      trees_needed: number
      spacing_m2_per_tree?: number
      estimated_plantation_cost_inr?: number
      estimated_maintenance_3yr_inr?: number
      recommended_species?: Array<{ common: string; scientific: string; benefit: string }>
      reasoning?: string
      assumptions?: { target_ndvi: number; canopy_per_tree_m2: number }
    }
    data_quality: {
      satellites: string[]
      image_dates: { start: string; end: string }
      scene_count: number
      confidence: string
      label: string
    }
  }
  interpretation: {
    headline: string
    summary: string
    recommendations: string[]
    caveats: string[]
    ai_generated: boolean
  }
  cached: boolean
}

export async function analyzeDrawnArea(
  geometry: GeoJsonPolygon,
  period: string,
  language: string,
): Promise<AnalyzeAreaResponse> {
  const res = await fetch(`${API_BASE}/api/v1/analyze`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ geometry, period: period.toLowerCase(), language: language.toLowerCase() }),
  })
  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as { detail?: string }
    throw new Error(err.detail || 'Failed to analyze drawn area.')
  }
  return (await res.json()) as AnalyzeAreaResponse
}

export interface GeeTileResponse {
  tile_url: string | null
  place_key?: string
  cache_key?: string
  layer: string
  season?: string
  period?: string
  tile_size?: number
  format?: string
  cog_status?: 'ready' | 'preparing' | 'missing'
  source_mode?: string
  bounds?: [number, number, number, number]
  min?: number
  max?: number
  image_dates?: { start: string; end: string }
  image_date?: string
  ndvi_image_date?: string | null
  lst_image_date?: string | null
  scene_count?: number
  confidence?: string
  data_source?: string
  expires_at?: string
  error?: { code: string; message: string }
}

export interface TileMetricsResponse {
  total_requests: number
  cache_hits: number
  mem_hits: number
  disk_hits: number
  not_modified: number
  cog_renders: number
  gee_fetches: number
  prewarmed_tiles: number
  gee_calls_saved: number
  hit_rate_pct: number
  p50_ms: number
  p95_ms: number
  cache_p50_ms: number
  cog_p50_ms: number
  gee_p50_ms: number
  cogs_ready: string[]
  cogs_preparing: string[]
}

export async function fetchLocalTileUrl(
  lat: number,
  lng: number,
  radiusKm: RadiusKm,
  period: Season,
  layer: 'lst' | 'ndvi',
  signal?: AbortSignal,
): Promise<GeeTileResponse | null> {
  try {
    const params = new URLSearchParams({
      lat: lat.toFixed(4),
      lng: lng.toFixed(4),
      r: String(radiusKm),
      period: period.toLowerCase(),
    })
    const res = await fetch(`${API_BASE}/api/v1/local/tiles/${layer}?${params.toString()}`, { signal })
    if (!res.ok) return null
    const data = (await res.json()) as GeeTileResponse
    if (data.tile_url) {
      if (data.tile_url.startsWith('/')) {
        data.tile_url = `${API_BASE}${data.tile_url}`
      } else if (!API_BASE && /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?\//i.test(data.tile_url)) {
        data.tile_url = data.tile_url.replace(/^https?:\/\/[^/]+/i, '')
      }
    }
    return data
  } catch (err) {
    if ((err as Error).name === 'AbortError') throw err
    return null
  }
}

export async function fetchCogStatus(
  placeKey: string,
  period: string,
  signal?: AbortSignal,
): Promise<{ cog_status: 'ready' | 'preparing' | 'missing' } | null> {
  try {
    const res = await fetch(
      `${API_BASE}/api/v1/tiles/status?place_key=${encodeURIComponent(placeKey)}&period=${period.toLowerCase()}`,
      { signal },
    )
    if (!res.ok) return null
    return (await res.json()) as { cog_status: 'ready' | 'preparing' | 'missing' }
  } catch (err) {
    if ((err as Error).name === 'AbortError') throw err
    return null
  }
}

export async function fetchTileMetrics(signal?: AbortSignal): Promise<TileMetricsResponse | null> {
  try {
    const res = await fetch(`${API_BASE}/api/v1/tiles/metrics`, { signal })
    if (!res.ok) return null
    return (await res.json()) as TileMetricsResponse
  } catch {
    return null
  }
}
