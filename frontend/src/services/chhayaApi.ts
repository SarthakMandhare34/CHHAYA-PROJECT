import type {
  GeoJsonPolygon,
  RadiusKm,
  ResponseMeta,
  Season,
  UnitsGeoJSON,
} from '../data/exploreData'

const API_BASE = (import.meta.env.VITE_API_URL as string | undefined)?.replace(/\/$/, '') || ''

const _inflightJsonRequests = new Map<string, Promise<unknown>>()
const _shortCache = new Map<string, { expiresAt: number; data: unknown }>()

async function fetchJsonDeduped<T>(
  url: string,
  options: { signal?: AbortSignal; ttlMs?: number; timeoutMs?: number } = {},
): Promise<T> {
  const { signal, ttlMs = 0, timeoutMs = 45_000 } = options

  if (ttlMs > 0) {
    const cached = _shortCache.get(url)
    if (cached && cached.expiresAt > Date.now()) {
      return cached.data as T
    }
  }

  let inFlight = _inflightJsonRequests.get(url) as Promise<T> | undefined
  if (!inFlight) {
    inFlight = (async () => {
      const timeoutCtrl = new AbortController()
      const timer = window.setTimeout(() => timeoutCtrl.abort(), timeoutMs)
      try {
        const res = await fetch(url, { signal: timeoutCtrl.signal })
        if (!res.ok) {
          const err = (await res.json().catch(() => ({}))) as { detail?: { message?: string } | string }
          const msg = typeof err.detail === 'string' ? err.detail : err.detail?.message
          throw new Error(msg || `Request failed (${res.status})`)
        }
        const json = (await res.json()) as T
        if (ttlMs > 0) {
          _shortCache.set(url, { expiresAt: Date.now() + ttlMs, data: json })
        }
        return json
      } finally {
        window.clearTimeout(timer)
        _inflightJsonRequests.delete(url)
      }
    })()
    _inflightJsonRequests.set(url, inFlight)
  }

  if (!signal) return inFlight
  if (signal.aborted) {
    throw new DOMException('Aborted', 'AbortError')
  }
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(new DOMException('Aborted', 'AbortError'))
    signal.addEventListener('abort', onAbort, { once: true })
    inFlight!.then(
      (val) => {
        signal.removeEventListener('abort', onAbort)
        resolve(val)
      },
      (err) => {
        signal.removeEventListener('abort', onAbort)
        reject(err)
      },
    )
  })
}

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

export interface ReverseGeocodeResult {
  name: string | null
  display_name: string | null
}

export async function reverseGeocodeDetails(
  lat: number,
  lon: number,
  signal?: AbortSignal,
): Promise<ReverseGeocodeResult> {
  // 1. Prefer backend reverse-geocode (server-side Nominatim with compliant User-Agent + Photon fallback)
  try {
    const res = await fetch(
      `${API_BASE}/api/v1/reverse-geocode?lat=${lat.toFixed(5)}&lng=${lon.toFixed(5)}`,
      { signal },
    )
    if (res.ok) {
      const data = (await res.json()) as { name?: string | null; display_name?: string | null }
      if (data.name || data.display_name) {
        return {
          name: data.name ?? data.display_name?.split(',')[0]?.trim() ?? null,
          display_name: data.display_name ?? null,
        }
      }
    }
  } catch (err) {
    if ((err as Error).name === 'AbortError') throw err
  }

  // 2. Direct Nominatim fallback
  try {
    const res = await fetch(
      `https://nominatim.openstreetmap.org/reverse?lat=${lat}&lon=${lon}&format=json&zoom=16&addressdetails=1&accept-language=en`,
      { signal },
    )
    if (res.ok) {
      const data = (await res.json()) as {
        address?: {
          suburb?: string
          neighbourhood?: string
          road?: string
          city_district?: string
          city?: string
          town?: string
          village?: string
          state?: string
        }
        display_name?: string
      }
      const addr = data.address
      const shortName = addr
        ? addr.suburb ||
          addr.neighbourhood ||
          addr.road ||
          addr.city_district ||
          addr.city ||
          addr.town ||
          addr.village ||
          addr.state ||
          null
        : data.display_name?.split(',')[0]?.trim() ?? null
      if (shortName || data.display_name) {
        return {
          name: shortName,
          display_name: data.display_name ?? null,
        }
      }
    }
  } catch (err) {
    if ((err as Error).name === 'AbortError') throw err
  }

  // 3. Photon (OSM) fallback
  try {
    const res = await fetch(`https://photon.komoot.io/reverse?lat=${lat}&lon=${lon}`, { signal })
    if (res.ok) {
      const data = (await res.json()) as {
        features?: Array<{
          properties?: { name?: string; street?: string; district?: string; city?: string; state?: string; country?: string }
        }>
      }
      const props = data.features?.[0]?.properties
      if (props) {
        const parts = [props.name || props.street, props.district, props.city, props.state, props.country].filter(Boolean)
        return {
          name: props.district || props.name || props.city || props.street || null,
          display_name: parts.length ? parts.join(', ') : null,
        }
      }
    }
  } catch (err) {
    if ((err as Error).name === 'AbortError') throw err
  }

  return { name: null, display_name: null }
}

export async function reverseGeocode(lat: number, lon: number, signal?: AbortSignal): Promise<string | null> {
  const details = await reverseGeocodeDetails(lat, lon, signal)
  return details.name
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
  return fetchJsonDeduped<LocalSummaryData>(`${API_BASE}/api/v1/local/summary?${params.toString()}`, {
    signal,
    ttlMs: 30_000,
    timeoutMs: 45_000,
  })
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
  return fetchJsonDeduped<UnitsGeoJSON>(`${API_BASE}/api/v1/local/units?${params.toString()}`, {
    signal,
    ttlMs: 30_000,
    timeoutMs: 45_000,
  })
}

export async function fetchLocalHotspots(
  lat: number,
  lng: number,
  radiusKm: RadiusKm,
  period: string,
  signal?: AbortSignal,
): Promise<LocalHotspotsData | null> {
  try {
    return await fetchJsonDeduped<LocalHotspotsData>(
      `${API_BASE}/api/v1/local/hotspots?lat=${lat.toFixed(4)}&lng=${lng.toFixed(4)}&r=${radiusKm}&period=${encodeURIComponent(period.toLowerCase())}&limit=5`,
      { signal, ttlMs: 30_000 },
    )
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
    return await fetchJsonDeduped<LocalPriorityZonesData>(
      `${API_BASE}/api/v1/local/priority-zones?lat=${lat.toFixed(4)}&lng=${lng.toFixed(4)}&r=${radiusKm}&period=${encodeURIComponent(period.toLowerCase())}&limit=${limit}`,
      { signal, ttlMs: 30_000 },
    )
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
    return await fetchJsonDeduped<PriorityZoneGeoJSON>(
      `${API_BASE}/api/v1/local/priority-zones?lat=${lat.toFixed(4)}&lng=${lng.toFixed(4)}&r=${radiusKm}&period=${encodeURIComponent(period.toLowerCase())}&limit=${limit}&format=geojson`,
      { signal, ttlMs: 30_000 },
    )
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

export interface CoolingIntervention {
  name: string
  category: string
  priority: 'High' | 'Medium' | 'Low'
  feasibility: string
  reason: string
  problem_addressed: string
  requirements: string[]
  water_requirements: string
  estimated_cost: string | null
  maintenance: string
  expected_benefits: string
  evidence_limitations: string
  validation_required: boolean
  field_verification: string[]
}

export interface CoolingMeasuredInputs {
  location: {
    name: string
    lat: number
    lng: number
    radius_km: number
    bbox_w_s_e_n: number[]
    period: string
    scope: 'neighborhood' | 'priority_zone'
    zone_id: string | null
  }
  lst: {
    mean_c: number | null
    min_c: number | null
    p90_c: number | null
    max_c: number | null
    delta_vs_surroundings_c: number | null
    is_hotspot: boolean | null
    source: string
  }
  ndvi: {
    mean: number | null
    min: number | null
    max: number | null
    delta_vs_surroundings: number | null
    source: string
  }
  ndmi: { mean: number | null; interpretation: string; source: string }
  ndwi: { mean: number | null; water_fraction: number | null; water_dominated: boolean; source: string }
  bsi: { mean: number | null; interpretation: string; source: string }
  land_cover: {
    built_up_pct: number | null
    tree_cover_pct: number | null
    grass_bare_pct: number | null
    wetland_pct: number | null
    source: string
  }
  buildings: {
    footprints_available: boolean
    open_buildings_sample_count: number | null
    open_buildings_capped: boolean
    source: string
  }
  roads_and_infrastructure: {
    available: boolean
    road_segments_count: number | null
    arterial_roads: string[]
    civic_amenities_count: number | null
    parks_mapped_count: number | null
    note: string
  }
  open_spaces: {
    plantable_ha: number
    estimated_trees_capacity: number
    population_exposed: number | null
    expected_cooling_c: number | null
  }
  weather: { air_temp_celsius: number | null; humidity_pct: number | null; source: string }
  scores: { urban_cooling_priority_score: number; plantation_suitability_score: number }
  soil_properties_status: string
  water_availability_status: string
  cost_data_available: boolean
  constraints: string[]
  missing_or_unverified: string[]
  satellites: string[]
  data_confidence: { ndvi: string; lst: string; mask: string }
}

export interface CoolingRecommendationResponse {
  location: string
  scope: 'neighborhood' | 'priority_zone'
  cooling_priority_score: number
  plantation_suitability_score: number
  overall_assessment: string
  recommended_interventions: CoolingIntervention[]
  missing_information: string[]
  next_actions: string[]
  measured_inputs: CoolingMeasuredInputs
  ai_generated: boolean
  fallback_used: boolean
  fallback_message: string | null
  model_used: string
  generated_at: string
}

export async function fetchCoolingRecommendations(
  params: {
    lat: number
    lng: number
    radiusKm: RadiusKm
    period: string
    name?: string | null
    zone?: Record<string, unknown> | null
  },
  signal?: AbortSignal,
): Promise<CoolingRecommendationResponse | null> {
  const res = await fetch(`${API_BASE}/api/v1/local/cooling-recommendations`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      lat: Number(params.lat.toFixed(4)),
      lng: Number(params.lng.toFixed(4)),
      r: params.radiusKm,
      period: params.period.toLowerCase(),
      name: params.name ?? null,
      zone: params.zone ?? null,
    }),
    signal,
  })
  if (!res.ok) return null
  return (await res.json()) as CoolingRecommendationResponse
}

export interface TreeRecommendationItem {
  common_name: string
  scientific_name: string
  family: string
  suitability_score: number
  planting_share_pct: number
  estimated_saplings: number
  why_required: string
  why_beneficial: string
  water_need: string
  drought_tolerance: string
  root_suitability: string
  mature_canopy_m2: number
  gbif_verified: boolean
  gbif_taxon_key: number | null
  gbif_url: string | null
  local_occurrences_50km: number | null
  reference_source: string
  unit_planting_cost_inr: number
  unit_maintenance_3yr_inr: number
  unit_total_cost_inr: number
  estimated_planting_cost_inr: number
  estimated_maintenance_3yr_inr: number
  estimated_total_cost_inr: number
}

export interface TreeCostSummary {
  total_saplings: number
  total_planting_cost_inr: number
  total_maintenance_3yr_inr: number
  total_3yr_budget_inr: number
  avg_cost_per_tree_inr: number
  cost_basis: string
}

export interface TreeRecommendationResponse {
  location: string
  biogeographic_zone: string
  lst_c: number | null
  ndvi_mean: number | null
  plantable_ha: number
  total_trees_capacity: number
  gbif_api_status: string
  recommendations: TreeRecommendationItem[]
  cost_summary: TreeCostSummary
  data_sources: string[]
}

export async function fetchTreeRecommendations(
  params: {
    lat: number
    lng: number
    radiusKm: RadiusKm
    period: string
    name?: string | null
    zone?: Record<string, unknown> | null
  },
  signal?: AbortSignal,
): Promise<TreeRecommendationResponse | null> {
  const res = await fetch(`${API_BASE}/api/v1/local/tree-recommendations`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      lat: Number(params.lat.toFixed(4)),
      lng: Number(params.lng.toFixed(4)),
      r: params.radiusKm,
      period: params.period.toLowerCase(),
      name: params.name ?? null,
      zone: params.zone ?? null,
    }),
    signal,
  })
  if (!res.ok) return null
  return (await res.json()) as TreeRecommendationResponse
}

export async function fetchLocalCorrelation(
  lat: number,
  lng: number,
  radiusKm: RadiusKm,
  period: string,
  signal?: AbortSignal,
): Promise<LocalCorrelationData | null> {
  try {
    return await fetchJsonDeduped<LocalCorrelationData>(
      `${API_BASE}/api/v1/local/correlation?lat=${lat.toFixed(4)}&lng=${lng.toFixed(4)}&r=${radiusKm}&period=${encodeURIComponent(period.toLowerCase())}`,
      { signal, ttlMs: 30_000 },
    )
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
    return await fetchJsonDeduped<CityTrendResponse>(
      `${API_BASE}/api/v1/local/trend?lat=${lat.toFixed(4)}&lng=${lng.toFixed(4)}&r=${radiusKm}&period=${encodeURIComponent(period.toLowerCase())}&months=12`,
      { signal, ttlMs: 60_000 },
    )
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

export interface OrganisationRecord {
  organisation_id: string
  organisation_name: string
  organisation_type: string
  chairman_or_ceo: string | null
  contact_person: string | null
  address: string | null
  district: string | null
  phone: string | null
  email: string | null
  valid_email: string | null
  website: string | null
  work_area: string | null
  work_categories: string[]
  bmc_association: string | null
  ward_department: string | null
  source_url: string
  source_page: number | null
  last_verified: string | null
}

export interface OrganisationListResponse {
  items: OrganisationRecord[]
  total: number
  page: number
  page_size: number
  total_pages: number
  filters: {
    districts: string[]
    work_areas: string[]
    organisation_types: string[]
  }
}

export interface CollaborationCreatePayload {
  organisation_id: string
  project_name: string
  project_location: string
  activity_type:
    | 'Tree Plantation'
    | 'Urban Greening'
    | 'Green Infrastructure'
    | 'Environmental Awareness'
    | 'Community Participation'
    | 'Other'
  user_name: string
  user_email: string
  contact_number?: string
  message: string
}

export interface CollaborationRecord {
  request_id: string
  organisation_id: string
  organisation_name: string
  project_name: string
  project_location: string
  activity_type: string
  user_name: string
  user_email: string
  contact_number: string | null
  message: string
  request_status: string
  email_status: string
  email_error: string | null
  notice: string | null
  direct_contact?: {
    phone?: string | null
    email?: string | null
    valid_email?: string | null
    contact_person?: string | null
    address?: string | null
  } | null
  created_at: string
}

export async function fetchOrganisations(
  params: {
    search?: string
    district?: string
    work_area?: string
    organisation_type?: string
    page?: number
    page_size?: number
  },
  signal?: AbortSignal,
): Promise<OrganisationListResponse> {
  const qs = new URLSearchParams()
  if (params.search?.trim()) qs.set('search', params.search.trim())
  if (params.district?.trim()) qs.set('district', params.district.trim())
  if (params.work_area?.trim()) qs.set('work_area', params.work_area.trim())
  if (params.organisation_type?.trim()) qs.set('organisation_type', params.organisation_type.trim())
  if (params.page) qs.set('page', String(params.page))
  if (params.page_size) qs.set('page_size', String(params.page_size))

  const res = await fetch(`${API_BASE}/api/v1/organisations?${qs.toString()}`, { signal })
  if (!res.ok) {
    throw new Error(`Failed to load organisations (${res.status})`)
  }
  return (await res.json()) as OrganisationListResponse
}

export async function fetchOrganisationDetail(
  organisationId: string,
  signal?: AbortSignal,
): Promise<OrganisationRecord> {
  const res = await fetch(`${API_BASE}/api/v1/organisations/${encodeURIComponent(organisationId)}`, { signal })
  if (!res.ok) {
    throw new Error(`Failed to load organisation details (${res.status})`)
  }
  return (await res.json()) as OrganisationRecord
}

export async function submitCollaborationRequest(
  payload: CollaborationCreatePayload,
): Promise<CollaborationRecord> {
  const res = await fetch(`${API_BASE}/api/v1/collaboration-requests`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })
  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as { detail?: string | Array<{ msg?: string }> }
    const msg =
      typeof err.detail === 'string'
        ? err.detail
        : Array.isArray(err.detail)
          ? err.detail.map((d) => d.msg).filter(Boolean).join('; ')
          : ''
    throw new Error(msg || `Failed to submit collaboration request (${res.status})`)
  }
  return (await res.json()) as CollaborationRecord
}

export async function fetchCollaborationRequests(
  userEmail?: string,
  signal?: AbortSignal,
): Promise<CollaborationRecord[]> {
  const qs = new URLSearchParams()
  if (userEmail?.trim()) qs.set('user_email', userEmail.trim())
  const suffix = qs.toString() ? `?${qs.toString()}` : ''
  const res = await fetch(`${API_BASE}/api/v1/collaboration-requests${suffix}`, { signal })
  if (!res.ok) {
    throw new Error(`Failed to load collaborations (${res.status})`)
  }
  return (await res.json()) as CollaborationRecord[]
}

export async function updateCollaborationStatus(
  requestId: string,
  requestStatus: 'Pending' | 'Contacted' | 'Accepted' | 'Rejected',
): Promise<CollaborationRecord> {
  const res = await fetch(`${API_BASE}/api/v1/collaboration-requests/${encodeURIComponent(requestId)}/status`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ request_status: requestStatus }),
  })
  if (!res.ok) {
    throw new Error(`Failed to update collaboration status (${res.status})`)
  }
  return (await res.json()) as CollaborationRecord
}

export type FieldReviewStatus = 'Submitted' | 'Under Review' | 'Reviewed' | 'Rejected'

export interface FieldZone {
  zone_id: string
  project_id: string
  zone_name: string
  assigned_area_ha: number
  target_trees: number
  reported_trees: number
  reviewed_trees: number
  reported_progress_pct: number
  reviewed_progress_pct: number
  pending_updates: number
}

export interface FieldUpdate {
  update_id: string
  project_id: string
  zone_id: string
  zone_name: string
  trees_planted: number
  plantation_date: string
  description: string
  photograph_url: string | null
  review_status: FieldReviewStatus
  submitted_at: string
}

export interface SurvivalCheck {
  check_id: string
  project_id: string
  zone_id: string | null
  zone_name: string | null
  original_trees_planted: number
  surviving_trees: number
  survival_pct: number
  follow_up_date: string
  photograph_url: string | null
  description: string
  submitted_at: string
}

export interface FieldProject {
  project_id: string
  organisation_id: string
  organisation_name: string
  collaboration_request_id: string | null
  project_name: string
  location: string
  assigned_area_ha: number
  target_trees: number
  start_date: string
  expected_completion_date: string
  description: string
  token_active: boolean
  token_revoked: boolean
  submission_token?: string | null
  reported_trees: number
  reviewed_trees: number
  reported_progress_pct: number
  reviewed_progress_pct: number
  pending_updates: number
  remaining_target: number
  latest_survival_pct: number | null
  zones: FieldZone[]
  updates: FieldUpdate[]
  survival_checks: SurvivalCheck[]
  created_at: string
}

export interface FieldProjectCreatePayload {
  project_name: string
  organisation_id: string
  collaboration_request_id?: string | null
  location: string
  assigned_area_ha: number
  target_trees: number
  start_date: string
  expected_completion_date: string
  description: string
}

export interface PublicNgoProject {
  project_name: string
  organisation_name: string
  location: string
  assigned_area_ha: number
  target_trees: number
  start_date: string
  expected_completion_date: string
  description: string
  zones: Array<{
    zone_id: string
    zone_name: string
    assigned_area_ha: number
    target_trees: number
  }>
}

export function resolveUploadUrl(path: string | null): string | null {
  if (!path) return null
  return path.startsWith('/') ? `${API_BASE}${path}` : path
}

export async function fetchFieldProjects(signal?: AbortSignal): Promise<FieldProject[]> {
  const res = await fetch(`${API_BASE}/api/v1/field-projects`, { signal })
  if (!res.ok) throw new Error(`Failed to load field projects (${res.status})`)
  return (await res.json()) as FieldProject[]
}

export async function createFieldProject(payload: FieldProjectCreatePayload): Promise<FieldProject> {
  const res = await fetch(`${API_BASE}/api/v1/field-projects`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })
  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as { detail?: string }
    throw new Error(err.detail || `Failed to create field project (${res.status})`)
  }
  return (await res.json()) as FieldProject
}

export async function addFieldZone(
  projectId: string,
  payload: { zone_name: string; assigned_area_ha: number; target_trees: number },
): Promise<FieldZone> {
  const res = await fetch(`${API_BASE}/api/v1/field-projects/${encodeURIComponent(projectId)}/zones`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  })
  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as { detail?: string }
    throw new Error(err.detail || `Failed to add zone (${res.status})`)
  }
  return (await res.json()) as FieldZone
}

export async function updateFieldUpdateStatus(updateId: string, reviewStatus: FieldReviewStatus): Promise<FieldUpdate> {
  const res = await fetch(`${API_BASE}/api/v1/field-updates/${encodeURIComponent(updateId)}/status`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ review_status: reviewStatus }),
  })
  if (!res.ok) throw new Error(`Failed to update review status (${res.status})`)
  return (await res.json()) as FieldUpdate
}

export async function regenerateFieldProjectToken(
  projectId: string,
): Promise<{ project_id: string; submission_token: string; token_active: boolean }> {
  const res = await fetch(`${API_BASE}/api/v1/field-projects/${encodeURIComponent(projectId)}/token/regenerate`, {
    method: 'POST',
  })
  if (!res.ok) throw new Error(`Failed to regenerate link (${res.status})`)
  return (await res.json()) as { project_id: string; submission_token: string; token_active: boolean }
}

export async function revokeFieldProjectToken(projectId: string): Promise<void> {
  const res = await fetch(`${API_BASE}/api/v1/field-projects/${encodeURIComponent(projectId)}/token/revoke`, {
    method: 'POST',
  })
  if (!res.ok) throw new Error(`Failed to revoke link (${res.status})`)
}

export async function fetchPublicNgoProject(token: string, signal?: AbortSignal): Promise<PublicNgoProject> {
  const res = await fetch(`${API_BASE}/api/v1/ngo/submit/${encodeURIComponent(token)}`, { signal })
  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as { detail?: string }
    throw new Error(err.detail || 'Submission link is invalid or has been revoked.')
  }
  return (await res.json()) as PublicNgoProject
}

export async function submitPublicNgoUpdate(token: string, formData: FormData): Promise<FieldUpdate> {
  const res = await fetch(`${API_BASE}/api/v1/ngo/submit/${encodeURIComponent(token)}/updates`, {
    method: 'POST',
    body: formData,
  })
  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as { detail?: string }
    throw new Error(err.detail || `Failed to submit update (${res.status})`)
  }
  return (await res.json()) as FieldUpdate
}

export async function submitPublicNgoSurvivalCheck(token: string, formData: FormData): Promise<SurvivalCheck> {
  const res = await fetch(`${API_BASE}/api/v1/ngo/submit/${encodeURIComponent(token)}/survival-checks`, {
    method: 'POST',
    body: formData,
  })
  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as { detail?: string }
    throw new Error(err.detail || `Failed to submit survival check (${res.status})`)
  }
  return (await res.json()) as SurvivalCheck
}
