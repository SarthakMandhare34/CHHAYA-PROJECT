export type PeriodId = 'summer' | 'monsoon' | 'winter' | 'last_90_days' | 'last_12_months'
export type Season = PeriodId | 'Summer' | 'Monsoon' | 'Winter'
export type Language = 'EN' | 'MR' | 'HI'
export type RadiusKm = 1 | 3 | 5 | 10

export const RADII_KM: RadiusKm[] = [1, 3, 5, 10]
export const DEFAULT_RADIUS_KM: RadiusKm = 3

// Neutral global map starting viewport when no location has been chosen yet (India-centred view without picking a city)
export const INITIAL_WORLD_CENTER: [number, number] = [78.9629, 20.5937]
export const INITIAL_WORLD_ZOOM = 4.2

export interface GeoJsonPolygon {
  type: 'Polygon'
  coordinates: number[][][]
}

export interface GeoJsonFeature {
  type: 'Feature'
  properties: Record<string, unknown>
  geometry:
    | GeoJsonPolygon
    | { type: 'Point'; coordinates: number[] }
    | { type: 'LineString'; coordinates: number[][] }
}

export interface UnitProperties {
  id: string
  h3_index?: string
  city?: string
  name: string
  name_source?: 'polygon' | 'place' | 'landmark' | 'road' | 'fallback' | null
  secondary_label?: string | null
  unit_type?: string
  distance_km?: number
  direction?: string
  h3_res?: number
  lst_celsius: number | null
  mean_ndvi: number | null
  hotspot: boolean
  priority_score: number | null
  trees_needed: number | null
  plantation_reasoning?: string
  tree_cover_pct: number | null
  rank?: number | null
}

export type WardProperties = UnitProperties

export interface UnitFeature {
  type: 'Feature'
  properties: UnitProperties
  geometry: GeoJsonPolygon
}

export type WardFeature = UnitFeature

export interface FocusMetadata {
  lat: number
  lng: number
  snapped_lat?: number
  snapped_lng?: number
  radius_km: number
  h3_res?: number
  cache_key?: string
  name?: string | null
}

export interface UnitsGeoJSON {
  type: 'FeatureCollection'
  features: UnitFeature[]
  focus?: FocusMetadata
  circle?: GeoJsonPolygon | null
  ring?: GeoJsonPolygon | null
  meta?: ResponseMeta
}

export type WardsGeoJSON = UnitsGeoJSON

export interface ResponseMeta {
  period?: string | null
  season?: string
  period_start?: string | null
  period_end?: string | null
  image_dates?: string[] | { start?: string; end?: string } | null
  satellites?: string[]
  scene_count?: number | null
  generated_at?: string
  confidence: string
  clean_obs_mean?: number | null
  cloud_free_fraction?: number | null
  lst_confidence?: string
  lst_clean_obs_mean?: number | null
  lst_cloud_free_fraction?: number | null
  data_source?: string
  stale?: boolean
}

export const HEAT_SCALE = [
  '#313695',
  '#74ADD1',
  '#FEE090',
  '#FDAE61',
  '#F46D43',
  '#A50026',
] as const

export const NDVI_SCALE = [
  '#0B4F28',
  '#2E8B57',
  '#9CCB4B',
  '#E9D985',
  '#A68A5B',
  '#6E4B2A',
] as const

export function getHeatColor(lst: number | null | undefined): string {
  if (lst === null || lst === undefined || Number.isNaN(lst)) return 'rgba(148, 163, 184, 0.14)'
  if (lst < 33) return HEAT_SCALE[0]
  if (lst < 35) return HEAT_SCALE[1]
  if (lst < 37) return HEAT_SCALE[2]
  if (lst < 39) return HEAT_SCALE[3]
  if (lst < 40.5) return HEAT_SCALE[4]
  return HEAT_SCALE[5]
}

export function getNdviColor(ndvi: number | null | undefined): string {
  if (ndvi === null || ndvi === undefined || Number.isNaN(ndvi)) return 'rgba(148, 163, 184, 0.14)'
  if (ndvi >= 0.6) return NDVI_SCALE[0]
  if (ndvi >= 0.4) return NDVI_SCALE[1]
  if (ndvi >= 0.2) return NDVI_SCALE[2]
  if (ndvi >= 0.1) return NDVI_SCALE[3]
  if (ndvi >= 0.0) return NDVI_SCALE[4]
  return NDVI_SCALE[5]
}

export function formatPeriodLabel(period: string): string {
  const map: Record<string, string> = {
    summer: 'Summer',
    monsoon: 'Monsoon',
    winter: 'Winter',
    last_90_days: 'Last 90 days',
    last_12_months: 'Last 12 months',
  }
  return map[period.toLowerCase()] ?? period
}
