import type { ExplorePeriod, ExploreUrlState, PlaceFocus, RadiusKm } from '../types/location'
import { ALLOWED_RADII_KM } from '../types/location'

export { ALLOWED_RADII_KM }

export function roundCoord(value: number): number {
  return Math.round(value * 10000) / 10000
}

export function normalizeRadius(raw: string | number | null | undefined): RadiusKm {
  const n = typeof raw === 'string' ? Number(raw) : raw
  if (n === 1 || n === 3 || n === 5 || n === 10) return n
  return 3
}

export function periodFromParam(raw: string | null): ExplorePeriod {
  const p = raw?.toLowerCase()
  if (p === 'monsoon') return 'Monsoon'
  if (p === 'winter') return 'Winter'
  return 'Summer'
}

export function parseExploreSearch(params: URLSearchParams): {
  focus: PlaceFocus | null
  layer: 'ndvi' | 'lst'
  period: ExplorePeriod
} {
  const lat = Number(params.get('lat'))
  const lng = Number(params.get('lng'))
  const hasFocus = Number.isFinite(lat) && Number.isFinite(lng)
  const layer = params.get('layer')?.toLowerCase() === 'lst' ? 'lst' : 'ndvi'
  const period = periodFromParam(params.get('period') ?? params.get('season'))
  if (!hasFocus) {
    return { focus: null, layer, period }
  }
  return {
    focus: {
      lat: roundCoord(lat),
      lng: roundCoord(lng),
      r: normalizeRadius(params.get('r')),
      name: params.get('name'),
    },
    layer,
    period,
  }
}

export function buildExploreSearch(state: Partial<ExploreUrlState> & { lat?: number | null; lng?: number | null }): URLSearchParams {
  const next = new URLSearchParams()
  if (state.lat != null && state.lng != null && Number.isFinite(state.lat) && Number.isFinite(state.lng)) {
    next.set('lat', roundCoord(state.lat).toFixed(4))
    next.set('lng', roundCoord(state.lng).toFixed(4))
    next.set('r', String(normalizeRadius(state.r ?? 3)))
  }
  if (state.name) next.set('name', state.name)
  next.set('layer', state.layer ?? 'ndvi')
  next.set('period', (state.period ?? 'Summer').toLowerCase())
  return next
}

export function zoomForRadius(r: number): number {
  if (r <= 1) return 14
  if (r <= 3) return 12.6
  if (r <= 5) return 12
  return 11
}

export function locateUser(): Promise<[number, number]> {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) {
      reject(new Error('Geolocation is not supported by this browser.'))
      return
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => resolve([pos.coords.longitude, pos.coords.latitude]),
      (err) => reject(new Error(err.message || 'Unable to access your current location.')),
      { enableHighAccuracy: true, timeout: 8000 },
    )
  })
}
