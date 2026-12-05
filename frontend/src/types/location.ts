export const ALLOWED_RADII_KM = [1, 3, 5, 10] as const
export type RadiusKm = (typeof ALLOWED_RADII_KM)[number]

export type ExplorePeriod = 'Summer' | 'Monsoon' | 'Winter'

export interface PlaceFocus {
  lat: number
  lng: number
  r: RadiusKm
  name: string | null
}

export interface ExploreUrlState extends PlaceFocus {
  layer: 'ndvi' | 'lst'
  period: ExplorePeriod
}

export interface LocalResponseMeta {
  period?: string | null
  image_dates?: { start?: string; end?: string } | string[] | null
  satellites?: string[]
  scene_count?: number | null
  confidence?: string
  generated_at?: string
  stale?: boolean
  data_source?: string
}

export interface LocalSummary {
  meta: LocalResponseMeta
  lat: number
  lng: number
  radius_km: number
  name: string | null
  cache_key: string
  h3_res: number
  periods: string[]
  ndvi_mean: number | null
  tree_cover_pct: number | null
  tree_cover_goal_pct: number
  lst_mean: number | null
  hotspot_share: number | null
  health_score: number | null
  health_components: Record<string, number>
  vs_surroundings: {
    ring_radius_km: number
    ndvi_delta: number | null
    lst_delta: number | null
    note?: string
  }
  units_count: number
  monsoon_notice: string | null
}

export interface LocalUnitsCollection {
  type: 'FeatureCollection'
  features: import('../data/exploreData').WardFeature[]
  focus?: {
    lat: number
    lng: number
    snapped_lat: number
    snapped_lng: number
    radius_km: number
    h3_res: number
    cache_key: string
    name: string | null
  }
  ring?: { type: 'Polygon'; coordinates: number[][][] } | null
  circle?: { type: 'Polygon'; coordinates: number[][][] } | null
  meta?: LocalResponseMeta
}
