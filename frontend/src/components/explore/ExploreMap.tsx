import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import * as maplibregl from 'maplibre-gl'
import maplibreWorkerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url'
import 'maplibre-gl/dist/maplibre-gl.css'

maplibregl.setWorkerUrl(maplibreWorkerUrl)
import { Loader2, LocateFixed, MapPin, Minus, Plus } from 'lucide-react'
import type { DrawMode } from './DrawToolbar'
import {
  INITIAL_WORLD_CENTER,
  INITIAL_WORLD_ZOOM,
  formatPeriodLabel,
  getHeatColor,
  getNdviColor,
  type GeoJsonFeature,
  type GeoJsonPolygon,
  type RadiusKm,
  type Season,
  type UnitFeature,
} from '../../data/exploreData'
import {
  getHoverCacheSize,
  getWeatherCellKey,
  inspectHoverPoint,
  type PointHoverWard,
  type PointWeatherData,
  type TileMetricsResponse,
} from '../../services/chhayaApi'
import {
  DevPerfPanel,
  HoverInspectorCard,
  formatHoverLiveText,
  type ClientPerfStats,
  type HoverCardState,
} from './HoverInspectorCard'
import { NeoButton, SegmentedControl } from './ui'

export interface MapFocusPoint {
  lat: number
  lng: number
  radiusKm: RadiusKm
  name: string | null
}

interface ExploreMapProps {
  focus: MapFocusPoint | null
  units: UnitFeature[]
  circle?: GeoJsonPolygon | null
  ring?: GeoJsonPolygon | null
  selectedUnit: UnitFeature | null
  onSelectUnit: (unit: UnitFeature | null) => void
  onPickLocation: (lat: number, lng: number) => void
  mode3D: boolean
  onChangeMode3D: (next: boolean) => void
  period: Season
  availablePeriods: string[]
  onChangePeriod: (next: Season) => void
  showLst: boolean
  showNdvi: boolean
  showHotspots: boolean
  showPriority: boolean
  showUnitOutlines: boolean
  showHexFill?: boolean
  showLabels?: boolean
  showBuildings?: boolean
  isDark: boolean
  layerOpacity?: number
  geeTileUrl?: string | null
  tileBounds?: number[] | null
  rasterLayerKey?: string | null
  tileSize?: number
  cogStatus?: 'ready' | 'preparing' | 'missing' | null
  sourceMode?: string | null
  rasterFetching?: boolean
  loadingData?: boolean
  onLocateUser?: (coords: [number, number]) => void
  onRequestLocate?: () => void
  onLocateError?: (message: string) => void
  drawMode?: DrawMode
  onDrawnGeometry?: (geometry: GeoJsonPolygon) => void
  onClickLiveWeather?: (lat: number, lng: number) => Promise<PointWeatherData | null>
  backendTileMetrics?: TileMetricsResponse | null
  gibsLayer?: string
  gibsDate?: string
  gibsOpacity?: number
  onGibsError?: (error: string | null) => void
  swipePct?: number | null
  swipeRightLabel?: string | null
}

function pointInRing(lon: number, lat: number, ring: number[][]): boolean {
  let inside = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0]
    const yi = ring[i][1]
    const xj = ring[j][0]
    const yj = ring[j][1]
    const intersect = (yi > lat) !== (yj > lat) && lon < ((xj - xi) * (lat - yi)) / (yj - yi + 1e-12) + xi
    if (intersect) inside = !inside
  }
  return inside
}

export default function ExploreMap({
  focus,
  units,
  circle = null,
  ring = null,
  selectedUnit,
  onSelectUnit,
  onPickLocation,
  mode3D,
  onChangeMode3D,
  period,
  availablePeriods,
  onChangePeriod,
  showLst,
  showNdvi,
  showHotspots,
  showPriority,
  showUnitOutlines,
  showHexFill = true,
  showLabels = true,
  showBuildings = true,
  isDark,
  layerOpacity = 0.7,
  geeTileUrl,
  tileBounds = null,
  rasterLayerKey = null,
  tileSize = 256,
  cogStatus = null,
  sourceMode = null,
  rasterFetching = false,
  loadingData = false,
  onLocateUser,
  onRequestLocate,
  onLocateError,
  drawMode = 'none',
  onDrawnGeometry,
  onClickLiveWeather,
  backendTileMetrics,
  gibsLayer = 'off',
  gibsDate,
  gibsOpacity = 0.7,
  onGibsError,
  swipePct = null,
  swipeRightLabel = null,
}: ExploreMapProps) {
  const wrapperRef = useRef<HTMLDivElement | null>(null)
  const containerRef = useRef<HTMLDivElement | null>(null)
  const mapRef = useRef<maplibregl.Map | null>(null)
  const markerRef = useRef<maplibregl.Marker | null>(null)
  const lastFittedKeyRef = useRef<string | null>(null)
  const hotspotMarkersRef = useRef<maplibregl.Marker[]>([])
  const popupRef = useRef<maplibregl.Popup | null>(null)
  const cardHoveredRef = useRef(false)

  const unitsRef = useRef<UnitFeature[]>(units)
  unitsRef.current = units
  const focusRef = useRef<MapFocusPoint | null>(focus)
  focusRef.current = focus
  const onSelectUnitRef = useRef(onSelectUnit)
  onSelectUnitRef.current = onSelectUnit
  const onPickLocationRef = useRef(onPickLocation)
  onPickLocationRef.current = onPickLocation
  const onDrawnRef = useRef(onDrawnGeometry)
  onDrawnRef.current = onDrawnGeometry
  const onWeatherRef = useRef(onClickLiveWeather)
  onWeatherRef.current = onClickLiveWeather
  const layerOpacityRef = useRef(layerOpacity)
  layerOpacityRef.current = layerOpacity
  const periodRef = useRef(period)
  periodRef.current = period

  // Double-buffering refs for zero-flicker raster cross-fade
  const activeBufferRef = useRef<{
    sourceId: string
    layerId: string
    key: string
    url: string
    tileSize: number
  } | null>(null)
  const pendingBufferRef = useRef<{
    sourceId: string
    layerId: string
    key: string
    url: string
    cleanup: () => void
  } | null>(null)
  const bufferSeqRef = useRef(0)
  const sourceBuildsRef = useRef(0)
  const isMovingRef = useRef(false)
  const hoverTimerRef = useRef<number | null>(null)
  const hoverAbortRef = useRef<AbortController | null>(null)
  const weatherByCellRef = useRef<Map<string, PointWeatherData>>(new Map())

  const [basemap, setBasemap] = useState<'light' | 'street' | 'satellite'>('light')
  const [pinDropMode, setPinDropMode] = useState(false)
  const [mapReady, setMapReady] = useState(false)
  const [tilesLoading, setTilesLoading] = useState(false)
  const [hasInitialRaster, setHasInitialRaster] = useState(false)
  const [hoveredUnitId, setHoveredUnitId] = useState<string | null>(null)
  const [keyboardCrosshair, setKeyboardCrosshair] = useState<[number, number] | null>(null)
  const [crosshairPx, setCrosshairPx] = useState<{ x: number; y: number } | null>(null)
  const [containerSize, setContainerSize] = useState<{ w: number; h: number }>({ w: 1200, h: 720 })

  const [hoverState, setHoverState] = useState<HoverCardState>({
    status: 'idle',
    x: 0,
    y: 0,
    lat: 0,
    lng: 0,
    isTouch: false,
    isKeyboard: false,
    data: null,
    hoveredWard: null,
    weather: null,
    weatherLoading: false,
  })

  const [perfStats, setPerfStats] = useState<ClientPerfStats>({
    sourceMode: sourceMode || 'gee_proxy',
    tileSize,
    sourceBuilds: 0,
    lastBatchMs: null,
    tileTimingsMs: [],
    clientCacheHits: 0,
    hoverCacheSize: 0,
    lastHoverMs: null,
  })

  useEffect(() => {
    setPerfStats((prev) => ({
      ...prev,
      sourceMode: sourceMode || prev.sourceMode,
      tileSize,
    }))
  }, [sourceMode, tileSize])

  const unitSummaryById = useMemo(() => {
    const sorted = [...units].sort(
      (a, b) =>
        (b.properties.priority_score ?? -1) - (a.properties.priority_score ?? -1) ||
        (b.properties.lst_celsius ?? -999) - (a.properties.lst_celsius ?? -999),
    )
    const total = sorted.length
    const map = new Map<string, PointHoverWard>()
    sorted.forEach((u, idx) => {
      const hasScore = u.properties.priority_score !== null && u.properties.priority_score !== undefined
      map.set(u.properties.id, {
        id: u.properties.id,
        name: u.properties.name,
        name_source: u.properties.name_source,
        secondary_label: u.properties.secondary_label,
        mean_ndvi: u.properties.mean_ndvi,
        lst_celsius: u.properties.lst_celsius,
        tree_cover_pct: u.properties.tree_cover_pct,
        priority_score: u.properties.priority_score,
        rank: u.properties.rank ?? (hasScore ? idx + 1 : null),
        total_units: total,
        unit_type: u.properties.unit_type ?? 'h3',
        distance_km: u.properties.distance_km,
        direction: u.properties.direction,
      })
    })
    return map
  }, [units])
  const unitSummaryRef = useRef(unitSummaryById)
  unitSummaryRef.current = unitSummaryById

  useEffect(() => {
    const el = wrapperRef.current
    if (!el) return
    const update = () => setContainerSize({ w: el.clientWidth, h: el.clientHeight })
    update()
    const ro = new ResizeObserver(update)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  useEffect(() => {
    if (!import.meta.env.DEV || typeof PerformanceObserver === 'undefined') return
    try {
      const obs = new PerformanceObserver((list) => {
        const entries = list.getEntries() as PerformanceResourceTiming[]
        const tileEntries = entries.filter((e) => e.name.includes('/api/v1/tiles/'))
        if (tileEntries.length === 0) return
        setPerfStats((prev) => {
          const nextTimings = [...prev.tileTimingsMs, ...tileEntries.map((e) => Math.round(e.duration))].slice(-200)
          const cacheHits = tileEntries.filter((e) => e.transferSize === 0).length
          return {
            ...prev,
            tileTimingsMs: nextTimings,
            clientCacheHits: prev.clientCacheHits + cacheHits,
          }
        })
      })
      obs.observe({ type: 'resource', buffered: false })
      return () => obs.disconnect()
    } catch {
      return
    }
  }, [])

  // Initialize MapLibre GL JS once with large tile cache
  useEffect(() => {
    if (!containerRef.current) return

    const initialCenter: [number, number] = focus
      ? [focus.lng, focus.lat]
      : INITIAL_WORLD_CENTER
    const initialZoom = focus ? 12.6 : INITIAL_WORLD_ZOOM

    const map = new maplibregl.Map({
      container: containerRef.current,
      maxTileCacheSize: 512,
      maxTileCacheZoomLevels: 8,
      style: {
        version: 8,
        glyphs: 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf',
        sources: {
          osm: {
            type: 'raster',
            tiles: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'],
            tileSize: 256,
            attribution: '© OpenStreetMap contributors',
          },
          satellite: {
            type: 'raster',
            tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'],
            tileSize: 256,
            attribution: '© Esri, Maxar, Earthstar Geographics',
          },
          ofm: {
            type: 'vector',
            url: 'https://tiles.openfreemap.org/planet',
            attribution: '© OpenFreeMap © OpenStreetMap contributors',
          },
        },
        layers: [
          {
            id: 'osm-tiles',
            type: 'raster',
            source: 'osm',
            paint: {
              'raster-fade-duration': 100,
              'raster-saturation': -0.7,
              'raster-contrast': -0.15,
              'raster-brightness-min': 0.12,
              'raster-brightness-max': 1.0,
            },
          },
          {
            id: 'satellite-tiles',
            type: 'raster',
            source: 'satellite',
            layout: {
              visibility: 'none',
            },
            paint: {
              'raster-fade-duration': 100,
            },
          },
        ],
      },
      center: initialCenter,
      zoom: initialZoom,
      pitch: mode3D ? 55 : 0,
      bearing: mode3D ? -18 : 0,
    })

    map.on('movestart', () => {
      isMovingRef.current = true
    })
    map.on('moveend', () => {
      isMovingRef.current = false
    })

    map.on('load', () => {
      map.addSource('wards', {
        type: 'geojson',
        data: {
          type: 'FeatureCollection',
          features: [],
        },
      })

      map.addSource('focus-ring', {
        type: 'geojson',
        data: {
          type: 'FeatureCollection',
          features: [],
        },
      })

      // 2D flat fill for H3 units
      map.addLayer({
        id: 'wards-fill',
        type: 'fill',
        source: 'wards',
        paint: {
          'fill-color': ['get', 'fillColor'],
          'fill-opacity': 0.14,
        },
      })

      // 3D extruded blocks
      map.addLayer({
        id: 'wards-extrusion',
        type: 'fill-extrusion',
        source: 'wards',
        layout: {
          visibility: 'none',
        },
        paint: {
          'fill-extrusion-color': ['get', 'fillColor'],
          'fill-extrusion-height': ['get', 'extrudeHeight'],
          'fill-extrusion-base': 0,
          'fill-extrusion-opacity': 0.8,
        },
      })

      // H3 unit outlines
      map.addLayer({
        id: 'wards-outline',
        type: 'line',
        source: 'wards',
        paint: {
          'line-color': ['case', ['==', ['get', 'isSelected'], true], '#10282A', 'rgba(31,111,84,0.45)'],
          'line-width': ['case', ['==', ['get', 'isSelected'], true], 2.5, 1.1],
          'line-opacity': 0.85,
        },
      })

      // OpenFreeMap vector building footprints (2D + 3D extrusion) above raster/hex fill
      map.addLayer({
        id: 'buildings-fill',
        type: 'fill',
        source: 'openfreemap',
        'source-layer': 'building',
        minzoom: 13,
        layout: {
          visibility: showBuildings && !mode3D ? 'visible' : 'none',
        },
        paint: {
          'fill-color': isDark ? '#334155' : '#cbd5e1',
          'fill-opacity': 0.52,
        },
      })

      map.addLayer({
        id: 'buildings-outline',
        type: 'line',
        source: 'openfreemap',
        'source-layer': 'building',
        minzoom: 13.5,
        layout: {
          visibility: showBuildings && !mode3D ? 'visible' : 'none',
        },
        paint: {
          'line-color': isDark ? 'rgba(226, 232, 240, 0.55)' : 'rgba(15, 23, 42, 0.45)',
          'line-width': 0.8,
        },
      })

      map.addLayer({
        id: 'buildings-extrusion',
        type: 'fill-extrusion',
        source: 'openfreemap',
        'source-layer': 'building',
        minzoom: 13,
        layout: {
          visibility: showBuildings && mode3D ? 'visible' : 'none',
        },
        paint: {
          'fill-extrusion-color': isDark ? '#475569' : '#cbd5e1',
          'fill-extrusion-height': ['coalesce', ['get', 'render_height'], 8],
          'fill-extrusion-base': ['coalesce', ['get', 'render_min_height'], 0],
          'fill-extrusion-opacity': 0.78,
        },
      })

      // Fast filter-only hover outline highlight
      map.addLayer({
        id: 'wards-hover-outline',
        type: 'line',
        source: 'wards',
        filter: ['==', ['get', 'id'], ''],
        paint: {
          'line-color': '#10282A',
          'line-width': 2.6,
          'line-opacity': 0.95,
        },
      })

      // Focus circle (inner) and 2x surroundings comparison ring (outer dashed)
      map.addLayer({
        id: 'focus-circle-outline',
        type: 'line',
        source: 'focus-ring',
        filter: ['==', ['get', 'kind'], 'circle'],
        paint: {
          'line-color': '#1F6F54',
          'line-width': 2.0,
          'line-opacity': 0.9,
        },
      })
      map.addLayer({
        id: 'focus-surroundings-outline',
        type: 'line',
        source: 'focus-ring',
        filter: ['==', ['get', 'kind'], 'ring'],
        paint: {
          'line-color': '#3D5957',
          'line-width': 1.4,
          'line-dasharray': [4, 3],
          'line-opacity': 0.65,
        },
      })

      // Independent Heat Hotspot boundary overlay
      map.addLayer({
        id: 'wards-hotspot-outline',
        type: 'line',
        source: 'wards',
        filter: ['==', ['get', 'hotspot'], true],
        paint: {
          'line-color': '#A50026',
          'line-width': 2.5,
          'line-dasharray': [3, 2],
          'line-opacity': 0.9,
        },
      })

      // Independent Priority Planting Zone overlay
      map.addLayer({
        id: 'wards-priority-outline',
        type: 'line',
        source: 'wards',
        filter: ['>=', ['coalesce', ['get', 'priority_score'], -1], 70],
        layout: { visibility: 'none' },
        paint: {
          'line-color': '#1F6F54',
          'line-width': 2.8,
          'line-opacity': 0.95,
        },
      })

      // Google-Maps-Hybrid style vector road hints + crisp place/street labels above rasters & H3 hexagons
      const labelExpr: maplibregl.ExpressionSpecification = [
        'coalesce',
        ['get', 'name:latin'],
        ['get', 'name_en'],
        ['get', 'name'],
      ]
      const darkOrSat = basemap === 'satellite'
      const textMainColor = darkOrSat ? '#f8fafc' : '#0f172a'
      const textSubColor = darkOrSat ? '#e2e8f0' : '#1e293b'
      const haloMainColor = darkOrSat ? 'rgba(15, 23, 42, 0.92)' : 'rgba(255, 255, 255, 0.94)'

      map.addLayer({
        id: 'labels-road-lines',
        type: 'line',
        source: 'ofm',
        'source-layer': 'transportation',
        minzoom: 11,
        filter: [
          'in',
          ['get', 'class'],
          ['literal', ['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'minor']],
        ],
        layout: {
          visibility: showLabels ? 'visible' : 'none',
          'line-cap': 'round',
          'line-join': 'round',
        },
        paint: {
          'line-color': darkOrSat ? 'rgba(255, 255, 255, 0.5)' : 'rgba(255, 255, 255, 0.72)',
          'line-opacity': ['interpolate', ['linear'], ['zoom'], 11, 0.16, 14, 0.34, 17, 0.48],
          'line-width': [
            'match',
            ['get', 'class'],
            'motorway',
            2.4,
            'trunk',
            2.0,
            'primary',
            1.7,
            'secondary',
            1.25,
            'tertiary',
            0.95,
            0.6,
          ],
        },
      })

      map.addLayer({
        id: 'labels-water',
        type: 'symbol',
        source: 'ofm',
        'source-layer': 'water_name',
        minzoom: 10,
        layout: {
          visibility: showLabels ? 'visible' : 'none',
          'text-field': labelExpr,
          'text-font': ['Noto Sans Italic'],
          'text-size': ['interpolate', ['linear'], ['zoom'], 10, 10.5, 14, 12.5],
          'symbol-spacing': 320,
        },
        paint: {
          'text-color': darkOrSat ? '#7dd3fc' : '#0369a1',
          'text-halo-color': haloMainColor,
          'text-halo-width': 1.8,
          'text-halo-blur': 0.4,
        },
      })

      map.addLayer({
        id: 'labels-roads',
        type: 'symbol',
        source: 'ofm',
        'source-layer': 'transportation_name',
        minzoom: 12,
        layout: {
          visibility: showLabels ? 'visible' : 'none',
          'symbol-placement': 'line',
          'text-field': labelExpr,
          'text-font': ['Noto Sans Regular'],
          'text-size': ['interpolate', ['linear'], ['zoom'], 12, 10, 15, 12, 17, 13.5],
          'text-max-angle': 32,
          'symbol-spacing': 260,
          'text-padding': 4,
        },
        paint: {
          'text-color': textSubColor,
          'text-halo-color': haloMainColor,
          'text-halo-width': 1.9,
          'text-halo-blur': 0.35,
        },
      })

      map.addLayer({
        id: 'labels-poi-transit',
        type: 'symbol',
        source: 'ofm',
        'source-layer': 'poi',
        minzoom: 13.5,
        filter: [
          'in',
          ['get', 'class'],
          ['literal', ['railway', 'station', 'park', 'college', 'hospital', 'stadium']],
        ],
        layout: {
          visibility: showLabels ? 'visible' : 'none',
          'text-field': labelExpr,
          'text-font': ['Noto Sans Regular'],
          'text-size': 10.5,
          'text-max-width': 9,
          'text-optional': true,
          'text-padding': 6,
        },
        paint: {
          'text-color': darkOrSat ? '#cbd5e1' : '#334155',
          'text-halo-color': haloMainColor,
          'text-halo-width': 1.7,
        },
      })

      map.addLayer({
        id: 'labels-places-minor',
        type: 'symbol',
        source: 'ofm',
        'source-layer': 'place',
        minzoom: 11,
        filter: [
          'in',
          ['get', 'class'],
          ['literal', ['suburb', 'neighbourhood', 'quarter', 'hamlet', 'village', 'isolated_dwelling', 'locality']],
        ],
        layout: {
          visibility: showLabels ? 'visible' : 'none',
          'text-field': labelExpr,
          'text-font': ['Noto Sans Regular'],
          'text-size': ['interpolate', ['linear'], ['zoom'], 11, 10.5, 14, 12.5, 16, 14],
          'text-max-width': 8,
          'text-padding': 6,
        },
        paint: {
          'text-color': textMainColor,
          'text-halo-color': haloMainColor,
          'text-halo-width': 2.0,
          'text-halo-blur': 0.35,
        },
      })

      map.addLayer({
        id: 'labels-places-major',
        type: 'symbol',
        source: 'ofm',
        'source-layer': 'place',
        filter: ['in', ['get', 'class'], ['literal', ['city', 'town']]],
        layout: {
          visibility: showLabels ? 'visible' : 'none',
          'text-field': labelExpr,
          'text-font': ['Noto Sans Bold'],
          'text-size': ['interpolate', ['linear'], ['zoom'], 6, 11.5, 11, 14, 14, 16.5],
          'text-max-width': 9,
          'text-padding': 8,
        },
        paint: {
          'text-color': textMainColor,
          'text-halo-color': haloMainColor,
          'text-halo-width': 2.2,
          'text-halo-blur': 0.35,
        },
      })

      // Live drawing preview source & layers
      map.addSource('draw-preview', {
        type: 'geojson',
        data: { type: 'FeatureCollection', features: [] },
      })
      map.addLayer({
        id: 'draw-preview-fill',
        type: 'fill',
        source: 'draw-preview',
        paint: { 'fill-color': '#1F6F54', 'fill-opacity': 0.18 },
      })
      map.addLayer({
        id: 'draw-preview-line',
        type: 'line',
        source: 'draw-preview',
        paint: { 'line-color': '#1F6F54', 'line-width': 2.5, 'line-dasharray': [2, 2] },
      })
      map.addLayer({
        id: 'draw-preview-pts',
        type: 'circle',
        source: 'draw-preview',
        filter: ['==', '$type', 'Point'],
        paint: { 'circle-radius': 5, 'circle-color': '#ffffff', 'circle-stroke-color': '#1F6F54', 'circle-stroke-width': 2 },
      })

      const handleClick = (e: maplibregl.MapLayerMouseEvent) => {
        const feat = e.features?.[0]
        if (!feat?.properties?.id) return
        const found = unitsRef.current.find((u) => u.properties.id === feat.properties?.id)
        if (found) onSelectUnitRef.current(found)
      }

      map.on('click', 'wards-fill', handleClick)
      map.on('click', 'wards-extrusion', handleClick)
      map.on('mouseenter', 'wards-fill', () => {
        map.getCanvas().style.cursor = 'pointer'
      })
      map.on('mouseleave', 'wards-fill', () => {
        map.getCanvas().style.cursor = ''
      })
      map.on('error', (ev) => {
        const srcId = (ev as { sourceId?: string }).sourceId
        if (srcId === 'gibs-layer') {
          onGibsErrorRef.current?.(
            'NASA GIBS imagery unavailable for this date or zoom (cloud gap or not yet published). Try an earlier date.',
          )
        }
      })
      setMapReady(true)
    })

    mapRef.current = map
    return () => {
      activeBufferRef.current = null
      pendingBufferRef.current?.cleanup()
      pendingBufferRef.current = null
      map.remove()
      mapRef.current = null
      setMapReady(false)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Update hovered unit outline cleanly using filter only
  useEffect(() => {
    const map = mapRef.current
    if (!map || !mapReady || !map.getLayer('wards-hover-outline')) return
    map.setFilter('wards-hover-outline', ['==', ['get', 'id'], hoveredUnitId ?? ''])
    map.setPaintProperty('wards-hover-outline', 'line-color', basemap === 'satellite' ? '#5FD3A4' : '#10282A')
  }, [mapReady, hoveredUnitId, basemap])

  // Render focus circle + 2r surroundings ring and fit bounds
  useEffect(() => {
    const map = mapRef.current
    if (!map || !mapReady) return

    const ringSrc = map.getSource('focus-ring') as maplibregl.GeoJSONSource | undefined
    if (ringSrc) {
      const ringFeatures: GeoJsonFeature[] = []
      if (circle && circle.coordinates.length > 0) {
        ringFeatures.push({ type: 'Feature', properties: { kind: 'circle' }, geometry: circle })
      }
      if (ring && ring.coordinates.length > 0) {
        ringFeatures.push({ type: 'Feature', properties: { kind: 'ring' }, geometry: ring })
      }
      ringSrc.setData({
        type: 'FeatureCollection',
        features: ringFeatures,
      } as unknown as maplibregl.GeoJSONSourceSpecification['data'] & { type: 'FeatureCollection' })
    }

    if (!focus) {
      lastFittedKeyRef.current = null
      if (markerRef.current) {
        markerRef.current.remove()
        markerRef.current = null
      }
      return
    }

    const center: [number, number] = [focus.lng, focus.lat]
    if (!markerRef.current) {
      const m = new maplibregl.Marker({ color: '#1E5A41', draggable: true }).setLngLat(center).addTo(map)
      m.on('dragend', () => {
        const pos = m.getLngLat()
        onPickLocationRef.current(pos.lat, pos.lng)
      })
      markerRef.current = m
    } else {
      markerRef.current.setLngLat(center)
    }

    // Only fitBounds when the authoritative (lat, lng, radiusKm) changes — never jump when units/circle/name arrive
    const fitKey = `${focus.lat.toFixed(4)},${focus.lng.toFixed(4)},${focus.radiusKm}`
    if (lastFittedKeyRef.current === fitKey) {
      return
    }
    lastFittedKeyRef.current = fitKey

    const bounds = new maplibregl.LngLatBounds()
    const dlat = focus.radiusKm / 111.32
    const dlng = focus.radiusKm / (111.32 * Math.max(0.2, Math.cos((focus.lat * Math.PI) / 180)))
    bounds.extend([focus.lng - dlng, focus.lat - dlat])
    bounds.extend([focus.lng + dlng, focus.lat + dlat])

    const isDesktop = window.innerWidth >= 1024
    map.fitBounds(bounds, {
      padding: isDesktop
        ? { top: 90, bottom: 56, left: 390, right: 390 }
        : { top: 90, bottom: 250, left: 28, right: 28 },
      duration: 750,
    })
  }, [focus?.lat, focus?.lng, focus?.radiusKm, circle, ring, mapReady])

  // Pulse radar ring under the center pin while satellite layers or area metrics load
  useEffect(() => {
    const el = markerRef.current?.getElement()
    if (!el) return
    el.classList.toggle('chhaya-pin-radar', Boolean(loadingData || rasterFetching || tilesLoading))
  }, [loadingData, rasterFetching, tilesLoading, focus])

  // Toggle 2D/3D pitch & extrusion
  useEffect(() => {
    const map = mapRef.current
    if (!map) return
    map.easeTo({
      pitch: mode3D ? 55 : 0,
      bearing: mode3D ? -18 : 0,
      duration: 600,
    })
    if (map.getLayer('wards-fill') && map.getLayer('wards-extrusion')) {
      map.setLayoutProperty('wards-fill', 'visibility', mode3D ? 'none' : 'visible')
      map.setLayoutProperty('wards-extrusion', 'visibility', mode3D ? 'visible' : 'none')
    }
    if (map.getLayer('buildings-fill')) {
      map.setLayoutProperty('buildings-fill', 'visibility', showBuildings && !mode3D ? 'visible' : 'none')
    }
    if (map.getLayer('buildings-outline')) {
      map.setLayoutProperty('buildings-outline', 'visibility', showBuildings && !mode3D ? 'visible' : 'none')
    }
    if (map.getLayer('buildings-extrusion')) {
      map.setLayoutProperty('buildings-extrusion', 'visibility', showBuildings && mode3D ? 'visible' : 'none')
    }
  }, [mode3D, showBuildings])

  // Sync building colors on theme toggle
  useEffect(() => {
    const map = mapRef.current
    if (!map || !mapReady) return
    if (map.getLayer('buildings-fill')) {
      map.setPaintProperty('buildings-fill', 'fill-color', isDark ? '#334155' : '#cbd5e1')
    }
    if (map.getLayer('buildings-outline')) {
      map.setPaintProperty('buildings-outline', 'line-color', isDark ? 'rgba(226, 232, 240, 0.55)' : 'rgba(15, 23, 42, 0.45)')
    }
    if (map.getLayer('buildings-extrusion')) {
      map.setPaintProperty('buildings-extrusion', 'fill-extrusion-color', isDark ? '#475569' : '#cbd5e1')
    }
  }, [isDark, mapReady])

  // Update GeoJSON source when H3 units/layers/selection change
  useEffect(() => {
    const map = mapRef.current
    if (!map) return
    const src = map.getSource('wards') as maplibregl.GeoJSONSource | undefined
    if (!src) return

    const styledFeatures = units.map((u) => {
      let fillColor = 'rgba(31, 111, 84, 0.06)'
      if (showLst && u.properties.lst_celsius !== null) {
        fillColor = getHeatColor(u.properties.lst_celsius)
      } else if (showNdvi && u.properties.mean_ndvi !== null) {
        fillColor = getNdviColor(u.properties.mean_ndvi)
      }

      const lstVal = u.properties.lst_celsius ?? 30
      return {
        ...u,
        properties: {
          ...u.properties,
          fillColor,
          extrudeHeight: Math.max(40, (lstVal - 29) * 180),
          isSelected: selectedUnit?.properties.id === u.properties.id,
        },
      }
    })

    src.setData({
      type: 'FeatureCollection',
      features: styledFeatures as unknown as GeoJsonFeature[],
    } as unknown as maplibregl.GeoJSONSourceSpecification['data'] & { type: 'FeatureCollection' })

    if (map.getLayer('wards-outline')) {
      map.setLayoutProperty('wards-outline', 'visibility', showUnitOutlines ? 'visible' : 'none')
    }
    if (map.getLayer('wards-hotspot-outline')) {
      map.setLayoutProperty('wards-hotspot-outline', 'visibility', showHotspots ? 'visible' : 'none')
    }
    if (map.getLayer('wards-priority-outline')) {
      map.setLayoutProperty('wards-priority-outline', 'visibility', showPriority ? 'visible' : 'none')
    }
  }, [mapReady, units, showLst, showNdvi, showHotspots, showPriority, showUnitOutlines, selectedUnit])

  // Switch between Light, Street, and Satellite basemaps without recreating map
  useEffect(() => {
    const map = mapRef.current
    if (!map || !mapReady) return
    if (map.getLayer('satellite-tiles') && map.getLayer('osm-tiles')) {
      map.setLayoutProperty('satellite-tiles', 'visibility', basemap === 'satellite' ? 'visible' : 'none')
      map.setLayoutProperty('osm-tiles', 'visibility', basemap === 'satellite' ? 'none' : 'visible')
      if (basemap === 'light') {
        map.setPaintProperty('osm-tiles', 'raster-saturation', -0.8)
        map.setPaintProperty('osm-tiles', 'raster-contrast', -0.2)
        map.setPaintProperty('osm-tiles', 'raster-brightness-min', 0.18)
      } else if (basemap === 'street') {
        map.setPaintProperty('osm-tiles', 'raster-saturation', 0.0)
        map.setPaintProperty('osm-tiles', 'raster-contrast', 0.0)
        map.setPaintProperty('osm-tiles', 'raster-brightness-min', 0.0)
      }
    }
  }, [mapReady, basemap])

  // Sync top place & road labels visibility and satellite contrast halo (map stays bright even when UI theme is dark)
  useEffect(() => {
    const map = mapRef.current
    if (!map || !mapReady) return
    const darkOrSat = basemap === 'satellite'
    const textMainColor = darkOrSat ? '#f8fafc' : '#0f172a'
    const textSubColor = darkOrSat ? '#e2e8f0' : '#1e293b'
    const haloColor = darkOrSat ? 'rgba(15, 23, 42, 0.92)' : 'rgba(255, 255, 255, 0.94)'
    const vis = showLabels ? 'visible' : 'none'

    for (const id of [
      'labels-road-lines',
      'labels-water',
      'labels-roads',
      'labels-poi-transit',
      'labels-places-minor',
      'labels-places-major',
    ]) {
      if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', vis)
    }
    if (map.getLayer('labels-road-lines')) {
      map.setPaintProperty(
        'labels-road-lines',
        'line-color',
        darkOrSat ? 'rgba(255, 255, 255, 0.5)' : 'rgba(255, 255, 255, 0.72)',
      )
    }
    if (map.getLayer('labels-water')) {
      map.setPaintProperty('labels-water', 'text-color', darkOrSat ? '#7dd3fc' : '#0369a1')
      map.setPaintProperty('labels-water', 'text-halo-color', haloColor)
    }
    if (map.getLayer('labels-roads')) {
      map.setPaintProperty('labels-roads', 'text-color', textSubColor)
      map.setPaintProperty('labels-roads', 'text-halo-color', haloColor)
    }
    if (map.getLayer('labels-poi-transit')) {
      map.setPaintProperty('labels-poi-transit', 'text-color', darkOrSat ? '#cbd5e1' : '#334155')
      map.setPaintProperty('labels-poi-transit', 'text-halo-color', haloColor)
    }
    for (const id of ['labels-places-minor', 'labels-places-major']) {
      if (map.getLayer(id)) {
        map.setPaintProperty(id, 'text-color', textMainColor)
        map.setPaintProperty(id, 'text-halo-color', haloColor)
      }
    }
  }, [mapReady, showLabels, basemap])

  const onGibsErrorRef = useRef(onGibsError)
  onGibsErrorRef.current = onGibsError

  // Update raster & polygon opacity cleanly (supporting swipe compare blending when active)
  useEffect(() => {
    const map = mapRef.current
    if (!map || !mapReady) return
    const active = activeBufferRef.current
    const swipeWeight = swipePct !== null ? Math.max(0.05, Math.min(1, swipePct / 100)) : 1
    if (active && map.getLayer(active.layerId)) {
      map.setPaintProperty(active.layerId, 'raster-opacity', layerOpacity * swipeWeight)
    }
    if (map.getLayer('gibs-raster')) {
      const gibsWeight = swipePct !== null ? Math.max(0.05, 1 - swipePct / 100) : 1
      map.setPaintProperty('gibs-raster', 'raster-opacity', gibsOpacity * gibsWeight)
    }
    if (map.getLayer('wards-fill')) {
      const hasMetrics = units.some((u) => u.properties.lst_celsius !== null || u.properties.mean_ndvi !== null)
      const targetOpacity = !hasMetrics
        ? 0.08
        : showHexFill
          ? Math.min(0.85, Math.max(0.45, layerOpacity * 0.78))
          : 0.04
      map.setPaintProperty('wards-fill', 'fill-opacity', targetOpacity)
    }
    if (map.getLayer('wards-extrusion')) {
      map.setPaintProperty('wards-extrusion', 'fill-extrusion-opacity', Math.min(0.95, layerOpacity + 0.12))
    }
  }, [mapReady, geeTileUrl, layerOpacity, gibsOpacity, swipePct, showHexFill, units])

  // Double-buffered raster source/layer lifecycle
  useEffect(() => {
    const map = mapRef.current
    if (!map || !mapReady) return

    const removeLayerAndSource = (layerId: string, sourceId: string) => {
      try {
        if (map.getLayer(layerId)) map.removeLayer(layerId)
        if (map.getSource(sourceId)) map.removeSource(sourceId)
      } catch {
        // Ignore teardown race
      }
    }

    if (!geeTileUrl || !rasterLayerKey) {
      pendingBufferRef.current?.cleanup()
      pendingBufferRef.current = null
      const old = activeBufferRef.current
      activeBufferRef.current = null
      setTilesLoading(false)
      if (old) {
        if (map.getLayer(old.layerId)) {
          map.setPaintProperty(old.layerId, 'raster-opacity', 0)
        }
        window.setTimeout(() => removeLayerAndSource(old.layerId, old.sourceId), 210)
      }
      return
    }

    const active = activeBufferRef.current
    if (active && active.key === rasterLayerKey && active.url === geeTileUrl) {
      return
    }

    const pending = pendingBufferRef.current
    if (pending && pending.key === rasterLayerKey && pending.url === geeTileUrl) {
      return
    }

    if (pending) {
      pending.cleanup()
      pendingBufferRef.current = null
    }

    if (active && active.key.split(':')[0] !== rasterLayerKey.split(':')[0]) {
      activeBufferRef.current = null
      removeLayerAndSource(active.layerId, active.sourceId)
    }

    const seq = ++bufferSeqRef.current
    const newSourceId = `gee-raster-${seq}`
    const newLayerId = `gee-raster-layer-${seq}`
    const effectiveTileSize = tileSize >= 512 ? 512 : 256
    const loadStart = performance.now()

    map.addSource(newSourceId, {
      type: 'raster',
      tiles: [geeTileUrl],
      tileSize: effectiveTileSize,
    })

    map.addLayer(
      {
        id: newLayerId,
        type: 'raster',
        source: newSourceId,
        paint: {
          'raster-opacity': activeBufferRef.current ? 0 : layerOpacityRef.current,
          'raster-opacity-transition': { duration: 200, delay: 0 } as unknown as maplibregl.TransitionSpecification,
          'raster-fade-duration': 100,
          'raster-resampling': 'linear',
        },
      },
      'wards-fill',
    )

    setTilesLoading(true)
    let finished = false
    let fadeRemoveTimer: number | null = null
    let safetyTimer: number | null = null

    const detachListeners = () => {
      map.off('sourcedata', onSourceData)
      map.off('idle', onIdle)
      if (safetyTimer !== null) {
        window.clearTimeout(safetyTimer)
        safetyTimer = null
      }
    }

    const promoteBuffer = () => {
      if (finished) return
      finished = true
      detachListeners()
      if (pendingBufferRef.current?.sourceId === newSourceId) {
        pendingBufferRef.current = null
      }

      const old = activeBufferRef.current
      activeBufferRef.current = {
        sourceId: newSourceId,
        layerId: newLayerId,
        key: rasterLayerKey,
        url: geeTileUrl,
        tileSize: effectiveTileSize,
      }

      if (map.getLayer(newLayerId)) {
        map.setPaintProperty(newLayerId, 'raster-opacity', layerOpacityRef.current)
      }
      if (old && old.layerId !== newLayerId) {
        if (map.getLayer(old.layerId)) {
          map.setPaintProperty(old.layerId, 'raster-opacity', 0)
        }
        fadeRemoveTimer = window.setTimeout(() => {
          removeLayerAndSource(old.layerId, old.sourceId)
        }, 230)
      }

      const elapsed = Math.round(performance.now() - loadStart)
      sourceBuildsRef.current += 1
      setHasInitialRaster(true)
      setTilesLoading(false)
      setPerfStats((prev) => ({
        ...prev,
        sourceBuilds: sourceBuildsRef.current,
        lastBatchMs: elapsed,
        tileSize: effectiveTileSize,
      }))
    }

    const onSourceData = (e: maplibregl.MapSourceDataEvent) => {
      if (e.sourceId !== newSourceId) return
      if (e.isSourceLoaded || map.isSourceLoaded(newSourceId)) {
        promoteBuffer()
      }
    }

    const onIdle = () => {
      if (map.isSourceLoaded(newSourceId)) {
        promoteBuffer()
      }
    }

    map.on('sourcedata', onSourceData)
    map.on('idle', onIdle)
    safetyTimer = window.setTimeout(promoteBuffer, 5500)

    pendingBufferRef.current = {
      sourceId: newSourceId,
      layerId: newLayerId,
      key: rasterLayerKey,
      url: geeTileUrl,
      cleanup: () => {
        finished = true
        detachListeners()
        if (fadeRemoveTimer !== null) window.clearTimeout(fadeRemoveTimer)
        removeLayerAndSource(newLayerId, newSourceId)
      },
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mapReady, geeTileUrl, rasterLayerKey, tileSize])

  // GIBS NASA satellite layer (independent from GEE raster)
  useEffect(() => {
    const map = mapRef.current
    if (!map || !mapReady) return

    const sourceId = 'gibs-layer'
    const layerId = 'gibs-raster'

    if (gibsLayer === 'off' || !gibsDate) {
      if (map.getLayer(layerId)) map.removeLayer(layerId)
      if (map.getSource(sourceId)) map.removeSource(sourceId)
      return
    }

    // GIBS zoom limits & format verified from WMTSCapabilities.xml
    const layerConfig: Record<string, { minzoom: number; maxzoom: number; tms: string; ext: string }> = {
      VIIRS_SNPP_CorrectedReflectance_TrueColor: { minzoom: 0, maxzoom: 9, tms: 'GoogleMapsCompatible_Level9', ext: 'jpeg' },
      MODIS_Terra_CorrectedReflectance_TrueColor: { minzoom: 0, maxzoom: 9, tms: 'GoogleMapsCompatible_Level9', ext: 'jpeg' },
      MODIS_Terra_Land_Surface_Temp_Day: { minzoom: 0, maxzoom: 7, tms: 'GoogleMapsCompatible_Level7', ext: 'png' },
    }

    const { minzoom, maxzoom, tms, ext } = layerConfig[gibsLayer] || {
      minzoom: 0,
      maxzoom: 9,
      tms: 'GoogleMapsCompatible_Level9',
      ext: 'jpeg',
    }

    // Construct GIBS WMTS URL
    const gibsTileUrl = `https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/${gibsLayer}/default/${gibsDate}/${tms}/{z}/{y}/{x}.${ext}`

    if (!map.getSource(sourceId)) {
      map.addSource(sourceId, {
        type: 'raster',
        tiles: [gibsTileUrl],
        tileSize: 256,
        minzoom,
        maxzoom,
      })
    } else {
      // Update tiles if date/layer changed - must recreate source
      if (map.getLayer(layerId)) map.removeLayer(layerId)
      map.removeSource(sourceId)
      map.addSource(sourceId, {
        type: 'raster',
        tiles: [gibsTileUrl],
        tileSize: 256,
        minzoom,
        maxzoom,
      })
    }

    if (!map.getLayer(layerId)) {
      map.addLayer(
        {
          id: layerId,
          type: 'raster',
          source: sourceId,
          paint: {
            'raster-opacity': gibsOpacity,
            'raster-fade-duration': 300,
          },
        },
        'wards-fill', // Insert below wards so they're still visible
      )
    } else {
      map.setPaintProperty(layerId, 'raster-opacity', gibsOpacity)
    }
  }, [mapReady, gibsLayer, gibsDate, gibsOpacity])


  const findLocalUnit = useCallback((lat: number, lng: number): PointHoverWard | null => {
    for (const u of unitsRef.current) {
      const ringCoords = u.geometry.coordinates[0]
      if (ringCoords && ringCoords.length >= 3 && pointInRing(lng, lat, ringCoords)) {
        return unitSummaryRef.current.get(u.properties.id) ?? {
          id: u.properties.id,
          name: u.properties.name,
          name_source: u.properties.name_source,
          secondary_label: u.properties.secondary_label,
          mean_ndvi: u.properties.mean_ndvi,
          lst_celsius: u.properties.lst_celsius,
          tree_cover_pct: u.properties.tree_cover_pct,
          priority_score: u.properties.priority_score,
          rank: u.properties.rank ?? null,
          unit_type: u.properties.unit_type ?? 'h3',
          distance_km: u.properties.distance_km,
          direction: u.properties.direction,
        }
      }
    }
    return null
  }, [])

  const triggerHoverQuery = useCallback(
    (lat: number, lng: number, x: number, y: number, opts: { isTouch: boolean; isKeyboard: boolean; immediate?: boolean }) => {
      if (!focusRef.current) return
      if (hoverTimerRef.current !== null) {
        window.clearTimeout(hoverTimerRef.current)
        hoverTimerRef.current = null
      }
      hoverAbortRef.current?.abort()
      hoverAbortRef.current = null

      const localUnit = findLocalUnit(lat, lng)
      setHoveredUnitId(localUnit?.id ?? null)

      const cellKey = getWeatherCellKey(lat, lng)
      const cachedWeather = weatherByCellRef.current.get(cellKey) ?? null

      const unitNdvi = localUnit?.mean_ndvi ?? null
      const unitLst = localUnit?.lst_celsius ?? null
      const hasUnitPreview = unitNdvi !== null || unitLst !== null
      const unitPreviewData = hasUnitPreview
        ? {
            lat,
            lng,
            ndvi: unitNdvi,
            label:
              unitNdvi === null
                ? 'H3 summary'
                : unitNdvi >= 0.45
                  ? 'Healthy vegetation'
                  : unitNdvi >= 0.2
                    ? 'Moderate vegetation'
                    : unitNdvi >= 0.05
                      ? 'Sparse vegetation'
                      : 'Built / bare',
            ndvi_class:
              unitNdvi === null
                ? 'H3 Unit'
                : unitNdvi >= 0.45
                  ? 'Healthy'
                  : unitNdvi >= 0.2
                    ? 'Moderate'
                    : unitNdvi >= 0.05
                      ? 'Sparse'
                      : 'Built/Bare',
            ndvi_color:
              unitNdvi === null
                ? '#6E4B2A'
                : unitNdvi >= 0.45
                  ? '#1F6F54'
                  : unitNdvi >= 0.2
                    ? '#78B85B'
                    : unitNdvi >= 0.05
                      ? '#E9D985'
                      : '#A67C52',
            lst_celsius: unitLst,
            land_cover: null,
            satellite: 'H3 Unit',
            image_date: undefined,
            confidence: 'medium',
            data_source: 'H3 unit summary',
            no_data: false,
          }
        : null

      if (unitPreviewData) {
        setHoverState({
          status: 'ready',
          x,
          y,
          lat,
          lng,
          isTouch: opts.isTouch,
          isKeyboard: opts.isKeyboard,
          data: unitPreviewData,
          hoveredWard: localUnit,
          weather: cachedWeather,
          weatherLoading: false,
        })
      }

      const execute = async () => {
        const ctrl = new AbortController()
        hoverAbortRef.current = ctrl
        const t0 = performance.now()
        if (!unitPreviewData) {
          setHoverState((prev) => ({
            status: 'loading',
            x,
            y,
            lat,
            lng,
            isTouch: opts.isTouch,
            isKeyboard: opts.isKeyboard,
            data: prev.status === 'ready' ? prev.data : null,
            hoveredWard: localUnit,
            weather: cachedWeather,
            weatherLoading: prev.weatherLoading && prev.lat === lat && prev.lng === lng,
          }))
        }

        try {
          const result = await inspectHoverPoint(lat, lng, periodRef.current, ctrl.signal)
          if (ctrl.signal.aborted) return
          const elapsed = Math.round(performance.now() - t0)
          const mergedUnit = result.ward
            ? { ...localUnit, ...result.ward, rank: result.ward.rank ?? localUnit?.rank, total_units: result.ward.total_units ?? localUnit?.total_units }
            : localUnit
          setPerfStats((prev) => ({
            ...prev,
            hoverCacheSize: getHoverCacheSize(),
            lastHoverMs: elapsed,
          }))
          setHoverState({
            status: 'ready',
            x,
            y,
            lat,
            lng,
            isTouch: opts.isTouch,
            isKeyboard: opts.isKeyboard,
            data: result,
            hoveredWard: mergedUnit,
            weather: weatherByCellRef.current.get(cellKey) ?? null,
            weatherLoading: false,
          })
        } catch (err) {
          if ((err as Error).name === 'AbortError' || ctrl.signal.aborted) return
          if (unitPreviewData) return
          setHoverState({
            status: 'error',
            x,
            y,
            lat,
            lng,
            isTouch: opts.isTouch,
            isKeyboard: opts.isKeyboard,
            data: null,
            hoveredWard: localUnit,
            weather: weatherByCellRef.current.get(cellKey) ?? null,
            weatherLoading: false,
          })
        }
      }

      if (opts.immediate) {
        void execute()
      } else {
        hoverTimerRef.current = window.setTimeout(() => {
          void execute()
        }, 120)
      }
    },
    [findLocalUnit],
  )

  const handleTriggerLiveWeather = useCallback(async (lat: number, lng: number) => {
    if (!onWeatherRef.current) return
    const cellKey = getWeatherCellKey(lat, lng)
    const existing = weatherByCellRef.current.get(cellKey)
    if (existing) {
      setHoverState((prev) => (prev.status !== 'idle' ? { ...prev, weather: existing, weatherLoading: false } : prev))
      return
    }
    setHoverState((prev) => (prev.status !== 'idle' ? { ...prev, weatherLoading: true } : prev))
    const w = await onWeatherRef.current(lat, lng)
    if (w) {
      weatherByCellRef.current.set(cellKey, w)
    }
    setHoverState((prev) => (prev.status !== 'idle' ? { ...prev, weather: w ?? prev.weather, weatherLoading: false } : prev))
  }, [])

  // Interactive drawing + Hover/Tap Inspector + Click-to-pick-location
  useEffect(() => {
    const map = mapRef.current
    if (!map || !mapReady) return

    let pts: [number, number][] = []

    const updatePreview = (cursor?: [number, number]) => {
      const src = map.getSource('draw-preview') as maplibregl.GeoJSONSource | undefined
      if (!src) return
      const feats: GeoJsonFeature[] = pts.map((p) => ({
        type: 'Feature',
        properties: {},
        geometry: { type: 'Point', coordinates: p },
      }))
      const previewPts = cursor ? [...pts, cursor] : pts
      if (drawMode === 'rectangle' && previewPts.length === 2) {
        const [[x1, y1], [x2, y2]] = previewPts
        feats.push({
          type: 'Feature',
          properties: {},
          geometry: { type: 'Polygon', coordinates: [[[x1, y1], [x2, y1], [x2, y2], [x1, y2], [x1, y1]]] },
        })
      } else if (drawMode === 'circle' && previewPts.length === 2) {
        const [[cx, cy], [ex, ey]] = previewPts
        const r = Math.hypot(ex - cx, ey - cy)
        const ringPts: [number, number][] = Array.from({ length: 33 }, (_, i) => {
          const a = ((i % 32) / 32) * Math.PI * 2
          return [cx + r * Math.cos(a), cy + r * Math.sin(a)]
        })
        feats.push({ type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [ringPts] } })
      } else if (drawMode === 'polygon' && previewPts.length >= 2) {
        feats.push({ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: previewPts } })
      }
      src.setData({ type: 'FeatureCollection', features: feats } as unknown as Parameters<maplibregl.GeoJSONSource['setData']>[0])
    }

    const finishPolygon = (ringPts: [number, number][]) => {
      if (ringPts.length < 3) return
      const closed = [...ringPts, ringPts[0]]
      pts = []
      updatePreview()
      onDrawnRef.current?.({ type: 'Polygon', coordinates: [closed] })
    }

    const handleMapClick = (e: maplibregl.MapMouseEvent) => {
      const lngLat: [number, number] = [e.lngLat.lng, e.lngLat.lat]
      if (drawMode === 'none') {
        if (pinDropMode) {
          setPinDropMode(false)
          onPickLocationRef.current(e.lngLat.lat, e.lngLat.lng)
          return
        }
        // When no location has been picked yet, any click drops the focus pin
        if (!focusRef.current) {
          onPickLocationRef.current(e.lngLat.lat, e.lngLat.lng)
          return
        }
        const isTouchEvent =
          'ontouchstart' in window &&
          ((e.originalEvent as PointerEvent | undefined)?.pointerType === 'touch' ||
            (typeof TouchEvent !== 'undefined' && e.originalEvent instanceof TouchEvent))
        if (isTouchEvent) {
          triggerHoverQuery(e.lngLat.lat, e.lngLat.lng, e.point.x, e.point.y, {
            isTouch: true,
            isKeyboard: false,
            immediate: true,
          })
        }
        void handleTriggerLiveWeather(e.lngLat.lat, e.lngLat.lng)
        // Clicking outside existing H3 hexagons moves the selected pin right to that spot
        const features = map.queryRenderedFeatures(e.point, { layers: ['wards-fill'] })
        if (features.length === 0) {
          onPickLocationRef.current(e.lngLat.lat, e.lngLat.lng)
        }
        return
      }
      if (drawMode === 'rectangle') {
        pts.push(lngLat)
        updatePreview()
        if (pts.length === 2) {
          const [[x1, y1], [x2, y2]] = pts
          finishPolygon([[x1, y1], [x2, y1], [x2, y2], [x1, y2]])
        }
        return
      }
      if (drawMode === 'circle') {
        pts.push(lngLat)
        updatePreview()
        if (pts.length === 2) {
          const [[cx, cy], [ex, ey]] = pts
          const r = Math.hypot(ex - cx, ey - cy)
          const circleRing: [number, number][] = Array.from({ length: 32 }, (_, i) => {
            const a = (i / 32) * Math.PI * 2
            return [cx + r * Math.cos(a), cy + r * Math.sin(a)]
          })
          finishPolygon(circleRing)
        }
        return
      }
      if (drawMode === 'polygon') {
        pts.push(lngLat)
        updatePreview()
      }
    }

    const handleMouseMove = (e: maplibregl.MapMouseEvent) => {
      if (cardHoveredRef.current) return
      if (drawMode !== 'none') {
        if (pts.length > 0) updatePreview([e.lngLat.lng, e.lngLat.lat])
        return
      }
      if (isMovingRef.current || !focusRef.current) return
      triggerHoverQuery(e.lngLat.lat, e.lngLat.lng, e.point.x, e.point.y, {
        isTouch: false,
        isKeyboard: false,
      })
    }

    const handleMouseOut = () => {
      if (cardHoveredRef.current) return
      if (hoverTimerRef.current !== null) {
        window.clearTimeout(hoverTimerRef.current)
        hoverTimerRef.current = null
      }
      hoverAbortRef.current?.abort()
      setHoveredUnitId(null)
      setHoverState((prev) => (prev.isKeyboard || prev.isTouch ? prev : { ...prev, status: 'idle' }))
    }

    const handleDblClick = (e: maplibregl.MapMouseEvent) => {
      if (drawMode === 'polygon' && pts.length >= 3) {
        e.preventDefault()
        finishPolygon(pts)
      }
    }

    if (drawMode !== 'none') {
      if (hoverTimerRef.current !== null) window.clearTimeout(hoverTimerRef.current)
      hoverAbortRef.current?.abort()
      setHoveredUnitId(null)
      setHoverState((prev) => ({ ...prev, status: 'idle' }))
    }

    const canvas = map.getCanvas()
    const wrapperEl = wrapperRef.current
    canvas.style.cursor = drawMode !== 'none' || !focus || pinDropMode ? 'crosshair' : ''
    map.on('click', handleMapClick)
    map.on('mousemove', handleMouseMove)
    map.on('dblclick', handleDblClick)
    wrapperEl?.addEventListener('mouseleave', handleMouseOut)
    return () => {
      pts = []
      updatePreview()
      canvas.style.cursor = ''
      map.off('click', handleMapClick)
      map.off('mousemove', handleMouseMove)
      map.off('dblclick', handleDblClick)
      wrapperEl?.removeEventListener('mouseleave', handleMouseOut)
    }
  }, [mapReady, drawMode, pinDropMode, focus, triggerHoverQuery, handleTriggerLiveWeather])

  const handleWrapperKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLDivElement>) => {
      const map = mapRef.current
      if (!map || !mapReady) return
      if (e.key === 'Escape') {
        onSelectUnit(null)
        setKeyboardCrosshair(null)
        setCrosshairPx(null)
        setHoveredUnitId(null)
        setHoverState((prev) => ({ ...prev, status: 'idle' }))
        return
      }
      if (drawMode !== 'none' || !focusRef.current) return

      if (e.key === 'Enter' || e.key === ' ') {
        if (keyboardCrosshair) {
          e.preventDefault()
          void handleTriggerLiveWeather(keyboardCrosshair[1], keyboardCrosshair[0])
        }
        return
      }

      const arrows = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']
      if (!arrows.includes(e.key)) return
      e.preventDefault()

      const base = keyboardCrosshair ?? [map.getCenter().lng, map.getCenter().lat]
      const zoom = map.getZoom()
      const mult = e.shiftKey ? 3 : 1
      const step = (360 / Math.pow(2, zoom)) * 0.04 * mult
      let [lng, lat] = base
      if (e.key === 'ArrowUp') lat += step
      if (e.key === 'ArrowDown') lat -= step
      if (e.key === 'ArrowRight') lng += step
      if (e.key === 'ArrowLeft') lng -= step
      lat = Math.max(-85, Math.min(85, lat))
      lng = Math.max(-180, Math.min(180, lng))

      const next: [number, number] = [lng, lat]
      setKeyboardCrosshair(next)
      const pt = map.project(next)
      setCrosshairPx({ x: pt.x, y: pt.y })
      triggerHoverQuery(lat, lng, pt.x, pt.y, { isTouch: false, isKeyboard: true })
    },
    [mapReady, drawMode, keyboardCrosshair, onSelectUnit, handleTriggerLiveWeather, triggerHoverQuery],
  )

  useEffect(() => {
    const map = mapRef.current
    if (!map || !mapReady || !keyboardCrosshair) return
    const sync = () => {
      const pt = map.project(keyboardCrosshair)
      setCrosshairPx({ x: pt.x, y: pt.y })
    }
    map.on('move', sync)
    return () => {
      map.off('move', sync)
    }
  }, [mapReady, keyboardCrosshair])

  // Map-anchored hotspot markers (top 5 when populated)
  const hotspots = [...units]
    .filter((u) => u.properties.hotspot && u.properties.lst_celsius !== null)
    .sort((a, b) => (b.properties.lst_celsius ?? -999) - (a.properties.lst_celsius ?? -999))
    .slice(0, 5)

  useEffect(() => {
    const map = mapRef.current
    if (!map || !mapReady) return
    hotspotMarkersRef.current.forEach((m) => m.remove())
    hotspotMarkersRef.current = []

    if (!showHotspots || hotspots.length === 0) return

    hotspots.forEach((h, idx) => {
      const ringCoords = h.geometry.coordinates[0] || []
      if (ringCoords.length === 0) return
      const lng = ringCoords.reduce((s, p) => s + p[0], 0) / ringCoords.length
      const lat = ringCoords.reduce((s, p) => s + p[1], 0) / ringCoords.length
      const active = selectedUnit?.properties.id === h.properties.id

      const wrapper = document.createElement('div')
      wrapper.className = active ? 'z-10' : ''

      const el = document.createElement('button')
      el.type = 'button'
      el.setAttribute('aria-label', `Hotspot ${idx + 1}: ${h.properties.name}`)
      el.className = `flex items-center justify-center rounded-full border font-ibm font-semibold shadow-md transition-transform hover:scale-110 ${
        active
          ? 'h-8 w-8 border-[#10282A] bg-[#B83A1F] text-white text-[13px]'
          : 'h-6 w-6 border-[var(--line)] bg-[var(--surface)] text-[var(--ink)] text-[11px]'
      }`
      el.textContent = String(idx + 1)
      el.onclick = (ev) => {
        ev.stopPropagation()
        onSelectUnit(h)
      }
      wrapper.appendChild(el)

      const marker = new maplibregl.Marker({ element: wrapper }).setLngLat([lng, lat]).addTo(map)
      hotspotMarkersRef.current.push(marker)
    })

    return () => {
      hotspotMarkersRef.current.forEach((m) => m.remove())
      hotspotMarkersRef.current = []
    }
  }, [mapReady, units, showHotspots, selectedUnit])

  // Map-anchored Popup for selected H3 unit
  useEffect(() => {
    const map = mapRef.current
    if (!map || !mapReady) return
    if (popupRef.current) {
      popupRef.current.remove()
      popupRef.current = null
    }
    if (!selectedUnit) return

    const ringCoords = selectedUnit.geometry.coordinates[0] || []
    if (ringCoords.length === 0) return
    const lng = ringCoords.reduce((s, p) => s + p[0], 0) / ringCoords.length
    const lat = ringCoords.reduce((s, p) => s + p[1], 0) / ringCoords.length

    const p = selectedUnit.properties
    const unitLabel = p.hotspot ? 'Heat Hotspot · H3 Unit' : 'H3 Analysis Unit'
    const metricLine =
      p.lst_celsius !== null && p.mean_ndvi !== null
        ? `Surface ${p.lst_celsius.toFixed(1)}°C · NDVI ${p.mean_ndvi.toFixed(2)}`
        : p.distance_km !== undefined && p.direction
          ? `${p.distance_km.toFixed(1)} km ${p.direction} from focus · Metrics computed in Stages 2–4`
          : 'Metrics computed in Stages 2–4'

    const treesLine =
      p.trees_needed !== null && p.trees_needed !== undefined
        ? `<div style="font-size: 12px; color: #1e5a41; font-weight: 600; margin-top: 6px; padding-top: 6px; border-top: 1px solid rgba(23,40,47,0.1);">${p.trees_needed.toLocaleString()} trees suggested (estimate)</div>`
        : ''

    const reasoningHtml = p.plantation_reasoning
      ? `<div style="font-size: 11px; color: #344c44; margin-top: 4px; line-height: 1.35;">${p.plantation_reasoning}</div>`
      : ''

    const html = `
      <div style="font-family: 'IBM Plex Sans', sans-serif; min-width: 220px; max-width: 280px; color: #17282f;">
        <div style="font-size: 10px; font-weight: 700; letter-spacing: 0.1em; text-transform: uppercase; color: ${p.hotspot ? '#B83A1F' : '#1F6F54'};">
          ${unitLabel}
        </div>
        <div id="chhaya-unit-title" style="font-family: 'Fraunces', serif; font-size: 16px; font-weight: 600; margin-top: 2px;">
          ${p.name}
        </div>
        <div id="chhaya-unit-sub" style="font-size: 10px; color: #5b6d73; margin-top: 1px; ${p.secondary_label ? '' : 'display: none;'}">
          ${p.secondary_label ?? ''}
        </div>
        <div style="font-size: 12px; color: #344c44; margin-top: 4px;">
          ${metricLine}
        </div>
        ${treesLine}
        ${reasoningHtml}
        <button id="chhaya-set-pin-btn" type="button" style="margin-top: 8px; width: 100%; padding: 6px 8px; border-radius: 8px; border: 1px solid rgba(31,111,84,0.28); background: rgba(31,111,84,0.1); color: #1E5A41; font-size: 11px; font-weight: 600; cursor: pointer;">
          📍 Set as selected location
        </button>
      </div>
    `
    const popup = new maplibregl.Popup({ closeButton: true, closeOnClick: false, offset: 14 })
      .setLngLat([lng, lat])
      .setHTML(html)
      .addTo(map)
    popup.on('close', () => onSelectUnit(null))
    popupRef.current = popup

    const pinBtn = document.getElementById('chhaya-set-pin-btn')
    if (pinBtn) {
      pinBtn.onclick = () => {
        popup.remove()
        onSelectUnit(null)
        onPickLocationRef.current(lat, lng)
      }
    }

    return () => {
      popup.remove()
    }
  }, [mapReady, selectedUnit, onSelectUnit])

  const isLoadingOverlay = rasterFetching || tilesLoading
  const fallbackAreaLabel = focus?.name ?? (focus ? `${focus.lat.toFixed(3)}, ${focus.lng.toFixed(3)}` : 'Selected area')
  const periodOptions = (availablePeriods.length > 0 ? availablePeriods : ['summer', 'monsoon', 'winter']).map((id) => ({
    value: id as Season,
    label: formatPeriodLabel(id),
  }))

  return (
    <div
      ref={wrapperRef}
      tabIndex={0}
      role="application"
      aria-label="Interactive location heat and vegetation map. Use arrow keys to move inspection crosshair, Enter for live weather, Escape to clear."
      onKeyDown={handleWrapperKeyDown}
      className="relative h-full w-full bg-[#bcd6db] outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
    >
      <div ref={containerRef} className="h-full w-full" />

      {isLoadingOverlay && (
        <div className="pointer-events-none absolute inset-x-0 top-0 z-30 h-[3px] overflow-hidden bg-[var(--accent)]/20">
          <div className="h-full w-1/3 animate-[pulse_1s_ease-in-out_infinite] rounded-r-full bg-[var(--accent)]" />
        </div>
      )}
      {tilesLoading && !hasInitialRaster && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 z-10 animate-pulse bg-[var(--surface)]/15"
        />
      )}

      {keyboardCrosshair && crosshairPx && (
        <div
          aria-hidden="true"
          style={{ left: `${crosshairPx.x}px`, top: `${crosshairPx.y}px` }}
          className="pointer-events-none absolute z-20 -translate-x-1/2 -translate-y-1/2"
        >
          <div className="relative flex h-7 w-7 items-center justify-center rounded-full border-2 border-[var(--accent)] bg-[var(--surface)]/30 shadow-sm">
            <span className="h-1.5 w-1.5 rounded-full bg-[var(--accent)]" />
          </div>
        </div>
      )}

      <div className="sr-only" aria-live="polite" aria-atomic="true">
        {formatHoverLiveText(hoverState, fallbackAreaLabel)}
      </div>

      {/* Top-centre MapToolbar (desktop/tablet) */}
      <div className="pointer-events-none absolute inset-x-0 top-4 z-20 hidden justify-center px-4 md:flex">
        <div className="pointer-events-auto flex flex-wrap items-center gap-2 rounded-[18px] border border-[var(--line)] bg-[var(--surface)] p-1.5 shadow-[0_10px_30px_-6px_rgba(16,40,42,0.2)]">
          <SegmentedControl
            ariaLabel="Map dimension"
            size="sm"
            value={mode3D ? '3D' : '2D'}
            onChange={(v) => onChangeMode3D(v === '3D')}
            options={[
              { value: '2D', label: '2D' },
              { value: '3D', label: '3D' },
            ]}
          />
          <SegmentedControl
            ariaLabel="Analysis period"
            size="sm"
            value={period}
            onChange={onChangePeriod}
            options={periodOptions}
          />
          <SegmentedControl
            ariaLabel="Basemap style"
            size="sm"
            value={basemap}
            onChange={setBasemap}
            options={[
              { value: 'light', label: 'Light' },
              { value: 'street', label: 'Street' },
              { value: 'satellite', label: 'Satellite' },
            ]}
          />
        </div>
      </div>

      {/* Active fill layer + animated updating/COG status chips */}
      <div className="pointer-events-none absolute left-1/2 top-20 z-20 hidden -translate-x-1/2 flex-col items-center gap-1.5 md:flex">
        {focus && (showLst || showNdvi || showPriority) && (
          <span className="font-ibm rounded-full border border-[var(--line)] bg-[var(--surface)] px-3 py-1 text-[11px] font-medium text-[var(--ink-2)] shadow-sm">
            Showing: {showLst ? 'Temperature' : showNdvi ? 'NDVI vegetation' : 'Priority zones'}
          </span>
        )}
        {(isLoadingOverlay || loadingData) && (
          <div className="font-ibm relative overflow-hidden rounded-full border border-[var(--accent)]/40 bg-[var(--surface)]/95 px-3.5 py-1.5 text-[11px] font-medium text-[var(--accent)] shadow-md backdrop-blur-sm">
            <div className="flex items-center gap-2">
              <span className="relative flex h-2 w-2">
                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-[var(--accent)] opacity-75" />
                <span className="relative inline-flex h-2 w-2 rounded-full bg-[var(--accent)]" />
              </span>
              <Loader2 size={12} className="animate-spin" />
              <span>{loadingData ? 'Analyzing satellite & H3 grid…' : 'Updating satellite layer…'}</span>
            </div>
            <div className="absolute bottom-0 left-0 right-0 h-[2px] overflow-hidden bg-[var(--accent)]/15">
              <div className="chhaya-sweep-bar h-full w-1/2 rounded-full bg-[var(--accent)]" />
            </div>
          </div>
        )}
        {!isLoadingOverlay && !loadingData && cogStatus === 'preparing' && (showLst || showNdvi) && (
          <div className="font-ibm relative overflow-hidden rounded-full border border-[var(--line)] bg-[var(--surface)]/95 px-3 py-1 text-[11px] font-medium text-[var(--ink-2)] shadow-sm">
            <div className="flex items-center gap-1.5">
              <Loader2 size={11} className="animate-spin text-[var(--accent)]" />
              <span>Preparing high-speed layer…</span>
            </div>
            <div className="absolute bottom-0 left-0 right-0 h-[2px] overflow-hidden bg-[var(--accent)]/10">
              <div className="chhaya-sweep-bar h-full w-1/2 rounded-full bg-[var(--accent)]/70" />
            </div>
          </div>
        )}
      </div>

      <HoverInspectorCard
        state={hoverState}
        containerWidth={containerSize.w}
        containerHeight={containerSize.h}
        fallbackArea={fallbackAreaLabel}
        onRequestWeather={(wLat, wLng) => {
          void handleTriggerLiveWeather(wLat, wLng)
        }}
        onSelectLocation={(pLat, pLng) => {
          cardHoveredRef.current = false
          setHoverState((prev) => ({ ...prev, status: 'idle' }))
          setHoveredUnitId(null)
          onPickLocationRef.current(pLat, pLng)
        }}
        onCardMouseEnter={() => {
          cardHoveredRef.current = true
          if (hoverTimerRef.current !== null) {
            window.clearTimeout(hoverTimerRef.current)
            hoverTimerRef.current = null
          }
        }}
        onCardMouseLeave={() => {
          cardHoveredRef.current = false
        }}
        onClose={() => {
          cardHoveredRef.current = false
          setHoverState((prev) => ({ ...prev, status: 'idle' }))
          setHoveredUnitId(null)
        }}
      />

      <DevPerfPanel clientStats={perfStats} backendMetrics={backendTileMetrics ?? null} />

      {/* Bottom-right ZoomControls + Drop Pin button */}
      <div className="absolute bottom-6 right-4 z-20 hidden flex-col gap-2 md:flex lg:right-[376px]">
        <NeoButton
          variant={pinDropMode ? 'primary' : 'icon'}
          aria-label="Drop pin on map to select location"
          title={pinDropMode ? 'Click anywhere on map to drop pin' : 'Drop pin on map'}
          onClick={() => setPinDropMode((v) => !v)}
        >
          <MapPin size={18} />
        </NeoButton>
        <NeoButton
          variant="icon"
          aria-label="Zoom in"
          onClick={() => mapRef.current?.zoomIn()}
        >
          <Plus size={18} />
        </NeoButton>
        <NeoButton
          variant="icon"
          aria-label="Zoom out"
          onClick={() => mapRef.current?.zoomOut()}
        >
          <Minus size={18} />
        </NeoButton>
        <NeoButton
          variant="icon"
          aria-label="Use my location"
          title="Use my current location"
          onClick={() => {
            if (onRequestLocate) {
              onRequestLocate()
              return
            }
            if (!navigator.geolocation) {
              onLocateError?.('Geolocation is not supported by this browser.')
              return
            }
            navigator.geolocation.getCurrentPosition(
              (pos) => {
                onLocateUser?.([pos.coords.longitude, pos.coords.latitude])
              },
              (err) => {
                onLocateError?.(err.message || 'Unable to access your current location.')
              },
              { enableHighAccuracy: true, timeout: 12000, maximumAge: 0 },
            )
          }}
        >
          <LocateFixed size={18} />
        </NeoButton>
      </div>

      {/* Mobile Locate + Drop Pin Buttons */}
      <div className="absolute bottom-6 right-4 z-20 flex flex-col gap-2 md:hidden">
        <NeoButton
          variant={pinDropMode ? 'primary' : 'icon'}
          aria-label="Drop pin on map to select location"
          title={pinDropMode ? 'Tap anywhere on map to drop pin' : 'Drop pin on map'}
          onClick={() => setPinDropMode((v) => !v)}
        >
          <MapPin size={18} />
        </NeoButton>
        <NeoButton
          variant="icon"
          aria-label="Use my location"
          title="Use my current location"
          onClick={() => {
            if (onRequestLocate) {
              onRequestLocate()
              return
            }
            if (!navigator.geolocation) {
              onLocateError?.('Geolocation is not supported by this browser.')
              return
            }
            navigator.geolocation.getCurrentPosition(
              (pos) => {
                onLocateUser?.([pos.coords.longitude, pos.coords.latitude])
              },
              (err) => {
                onLocateError?.(err.message || 'Unable to access your current location.')
              },
              { enableHighAccuracy: true, timeout: 12000, maximumAge: 0 },
            )
          }}
        >
          <LocateFixed size={18} />
        </NeoButton>
      </div>

      {/* NASA GIBS Acknowledgement - required by NASA EOSDIS, visible when layer active */}
      {gibsLayer !== 'off' && (
        <div className="pointer-events-none absolute bottom-1 left-1 z-10 rounded-[4px] bg-white/90 px-2 py-1 text-[11px] font-medium text-black dark:bg-black/80 dark:text-white">
          NASA GIBS
        </div>
      )}

      {/* Date / Layer Swipe Split Indicator */}
      {swipePct !== null && (
        <div
          className="pointer-events-none fixed inset-y-0 z-10 w-[2px] bg-white/90 shadow-[0_0_8px_rgba(0,0,0,0.45)]"
          style={{ left: `${swipePct}%` }}
        >
          <div className="absolute left-3 top-24 whitespace-nowrap rounded-full bg-[var(--surface)]/95 px-2.5 py-1 text-[11px] font-semibold text-[var(--ink)] shadow">
            {swipeRightLabel || formatPeriodLabel(String(period))} ({swipePct}%)
          </div>
        </div>
      )}
    </div>
  )
}
