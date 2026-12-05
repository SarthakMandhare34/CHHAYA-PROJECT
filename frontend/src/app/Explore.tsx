import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import {
  Activity,
  ChevronRight,
  Compass,
  Download,
  Flame,
  Layers,
  LocateFixed,
  MapPin,
  Menu,
  Moon,
  Search,
  SlidersHorizontal,
  Sparkles,
  Sun,
  Trees,
  X,
} from 'lucide-react'
import { FloatingBottomDock, buildAppNavItems } from '../components/FloatingAppNav'
import ExploreMap, { type MapFocusPoint } from '../components/explore/ExploreMap'
import { VerifySourcesCard } from '../components/explore/VerifySourcesCard'
import {
  NasaAndScenePanel,
  getGibsTileUrl,
  getDefaultGibsDate,
  type GibsLayerId,
  type SingleDateMetrics,
} from '../components/NasaAndScenePanel'
import { DrawToolbar, type DrawMode } from '../components/explore/DrawToolbar'
import TrendChart from '../components/explore/TrendChart'
import {
  BottomSheet,
  HeatLegend,
  InsetField,
  IsoTerrainPreview,
  LayerSwitchRow,
  NeoButton,
  RankedList,
  ScoreRing,
  SegmentedControl,
  StatCard,
} from '../components/explore/ui'
import {
  DEFAULT_RADIUS_KM,
  RADII_KM,
  formatPeriodLabel,
  type GeoJsonPolygon,
  type RadiusKm,
  type Season,
  type UnitFeature,
} from '../data/exploreData'
import {
  analyzeDrawnArea,
  fetchCogStatus,
  fetchCoolingRecommendations,
  fetchLocalCorrelation,
  fetchLocalHotspots,
  fetchLocalPriorityZones,
  fetchLocalSummary,
  fetchLocalTileUrl,
  fetchLocalTrend,
  fetchLocalUnits,
  fetchPointWeather,
  fetchTileMetrics,
  reverseGeocodeDetails,
  searchLocations,
  type AnalyzeAreaResponse,
  type CityTrendResponse,
  type CoolingRecommendationResponse,
  type GeeTileResponse,
  type LocalCorrelationData,
  type LocalHotspotsData,
  type LocalPriorityZonesData,
  type LocalSummaryData,
  type PointWeatherData,
  type SearchLocationResult,
  type TileMetricsResponse,
} from '../services/chhayaApi'
import { detectCurrentPosition } from '../utils/geolocation'

type PanelTab = 'overview' | 'hotspots' | 'priority' | 'trend'

type LocationStatus =
  | 'initializing'
  | 'permission_required'
  | 'detecting'
  | 'available'
  | 'permission_denied'
  | 'unavailable'
  | 'manual'

const LAST_LOCATION_STORAGE_KEY = 'chhaya-last-location'

function readSavedLocation(): MapFocusPoint | null {
  if (typeof window === 'undefined') return null
  try {
    const raw = window.localStorage.getItem(LAST_LOCATION_STORAGE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<MapFocusPoint>
    if (
      typeof parsed.lat === 'number' &&
      typeof parsed.lng === 'number' &&
      Number.isFinite(parsed.lat) &&
      Number.isFinite(parsed.lng) &&
      parsed.lat >= -90 &&
      parsed.lat <= 90 &&
      parsed.lng >= -180 &&
      parsed.lng <= 180
    ) {
      return {
        lat: Number(parsed.lat.toFixed(4)),
        lng: Number(parsed.lng.toFixed(4)),
        radiusKm: parseRadiusParam(parsed.radiusKm != null ? String(parsed.radiusKm) : null),
        name: typeof parsed.name === 'string' && parsed.name.trim() ? parsed.name.trim() : null,
      }
    }
  } catch {
    // ignore storage errors
  }
  return null
}

function saveLastLocation(point: MapFocusPoint) {
  if (typeof window === 'undefined') return
  try {
    window.localStorage.setItem(LAST_LOCATION_STORAGE_KEY, JSON.stringify(point))
  } catch {
    // ignore storage errors
  }
}

function isInIndia(lat: number, lng: number): boolean {
  return lat >= 6.4 && lat <= 37.6 && lng >= 68.1 && lng <= 97.4
}

function defaultPeriodsFor(lat: number, lng: number): string[] {
  return isInIndia(lat, lng) ? ['summer', 'monsoon', 'winter'] : ['last_90_days', 'last_12_months']
}

function parseRadiusParam(raw: string | null): RadiusKm {
  const n = Number(raw)
  return (RADII_KM as readonly number[]).includes(n) ? (n as RadiusKm) : DEFAULT_RADIUS_KM
}

function parseInitialFocus(params: URLSearchParams): MapFocusPoint | null {
  const latRaw = params.get('lat')
  const lngRaw = params.get('lng')
  if (latRaw === null || lngRaw === null) return null
  const lat = Number(latRaw)
  const lng = Number(lngRaw)
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
    return null
  }
  return {
    lat: Number(lat.toFixed(4)),
    lng: Number(lng.toFixed(4)),
    radiusKm: parseRadiusParam(params.get('r')),
    name: params.get('name') || null,
  }
}

export function Explore() {
  const [searchParams, setSearchParams] = useSearchParams()
  const initialFocus = useMemo(() => parseInitialFocus(searchParams) ?? readSavedLocation(), []) // URL or saved location once on mount

  const [focus, setFocus] = useState<MapFocusPoint | null>(initialFocus)
  const [userSelectedLocation, setUserSelectedLocation] = useState<boolean>(() => Boolean(parseInitialFocus(searchParams)))
  const [locationStatus, setLocationStatus] = useState<LocationStatus>(() =>
    initialFocus ? (parseInitialFocus(searchParams) ? 'manual' : 'available') : 'initializing',
  )
  const [availablePeriods, setAvailablePeriods] = useState<string[]>(() =>
    initialFocus ? defaultPeriodsFor(initialFocus.lat, initialFocus.lng) : ['summer', 'monsoon', 'winter'],
  )
  const [period, setPeriod] = useState<Season>(() => {
    const urlPeriod = searchParams.get('period')?.toLowerCase()
    const valid = initialFocus ? defaultPeriodsFor(initialFocus.lat, initialFocus.lng) : ['summer', 'monsoon', 'winter']
    if (urlPeriod && valid.includes(urlPeriod)) return urlPeriod as Season
    return valid[0] as Season
  })

  const language = 'EN'

  const [isDark, setIsDark] = useState(() => {
    if (typeof document === 'undefined') return false
    try {
      const saved = window.localStorage.getItem('chhaya-theme')
      if (saved === 'dark' || saved === 'light') return saved === 'dark'
    } catch {
      // ignore storage errors
    }
    return document.documentElement.classList.contains('dark')
  })

  useEffect(() => {
    document.documentElement.classList.remove('theme-dark')
    document.documentElement.classList.toggle('dark', isDark)
    try {
      localStorage.setItem('chhaya-theme', isDark ? 'dark' : 'light')
    } catch {
      // ignore storage errors
    }
  }, [isDark])

  // Base layers (mutually exclusive: NDVI default) + Overlays
  const [showNdvi, setShowNdvi] = useState(() => searchParams.get('layer')?.toLowerCase() !== 'lst')
  const [showLst, setShowLst] = useState(() => searchParams.get('layer')?.toLowerCase() === 'lst')
  const [showHotspots, setShowHotspots] = useState(true)
  const [showPriority, setShowPriority] = useState(true)
  const [showUnitOutlines, setShowUnitOutlines] = useState(true)
  const [showHexFill, setShowHexFill] = useState(true)
  const [showLabels, setShowLabels] = useState(true)
  const [showBuildings, setShowBuildings] = useState(true)

  const [mode3D, setMode3D] = useState(false)
  const [layerOpacityInput, setLayerOpacityInput] = useState(0.74)
  const [layerOpacity, setLayerOpacity] = useState(0.74)

  // Units + Stage 1 local data
  const [units, setUnits] = useState<UnitFeature[]>([])
  const [focusCircle, setFocusCircle] = useState<GeoJsonPolygon | null>(null)
  const [focusRing, setFocusRing] = useState<GeoJsonPolygon | null>(null)
  const [h3Res, setH3Res] = useState<number>(9)
  const [selectedUnit, setSelectedUnit] = useState<UnitFeature | null>(null)

  const [localSummary, setLocalSummary] = useState<LocalSummaryData | null>(null)
  const [localHotspots, setLocalHotspots] = useState<LocalHotspotsData | null>(null)
  const [localPriority, setLocalPriority] = useState<LocalPriorityZonesData | null>(null)
  const [localCorrelation, setLocalCorrelation] = useState<LocalCorrelationData | null>(null)
  const [localTrend, setLocalTrend] = useState<CityTrendResponse | null>(null)
  const [coolingRecs, setCoolingRecs] = useState<CoolingRecommendationResponse | null>(null)
  const [loadingSustainability, setLoadingSustainability] = useState(false)
  const [loadingCorrelation, setLoadingCorrelation] = useState(false)
  const [loadingTrend, setLoadingTrend] = useState(false)
  const [hoveredCorrPoint, setHoveredCorrPoint] = useState<{
    id: string
    name: string
    ndvi: number
    lst: number
    hotspot?: boolean
  } | null>(null)
  const [loadingPlaceData, setLoadingPlaceData] = useState(false)
  const [placeDataError, setPlaceDataError] = useState<string | null>(null)

  // Raster tile state
  const [geeTileMeta, setGeeTileMeta] = useState<GeeTileResponse | null>(null)
  const [cogStatus, setCogStatus] = useState<'ready' | 'preparing' | 'missing' | null>(null)
  const [rasterFetching, setRasterFetching] = useState(false)
  const [backendTileMetrics, setBackendTileMetrics] = useState<TileMetricsResponse | null>(null)

  // Search + geolocation UI state
  const [searchQuery, setSearchQuery] = useState('')
  const [searchResults, setSearchResults] = useState<SearchLocationResult[]>([])
  const [searchOpen, setSearchOpen] = useState(false)
  const [searching, setSearching] = useState(false)
  const [locating, setLocating] = useState(false)
  const [locateNotice, setLocateNotice] = useState<string | null>(null)
  const [resolvedAddress, setResolvedAddress] = useState<string | null>(null)

  // Live weather on click
  const [clickedWeather, setClickedWeather] = useState<{
    lat: number
    lng: number
    data: PointWeatherData
  } | null>(null)

  // Draw / Analyze workflow
  const [drawMode, setDrawMode] = useState<DrawMode>('none')
  const [analyzingDraw, setAnalyzingDraw] = useState(false)
  const [analysisResult, setAnalysisResult] = useState<AnalyzeAreaResponse | null>(null)
  const [analysisError, setAnalysisError] = useState<string | null>(null)

  // Panels & responsive sheets
  const [activeTab, setActiveTab] = useState<PanelTab>('overview')
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false)
  const [mobileFiltersOpen, setMobileFiltersOpen] = useState(false)
  const [mobileSheetExpanded, setMobileSheetExpanded] = useState(false)
  const [tabletRightDrawerOpen, setTabletRightDrawerOpen] = useState(false)

  const searchAbortRef = useRef<AbortController | null>(null)
  const reverseAbortRef = useRef<AbortController | null>(null)
  const focusSeqRef = useRef(0)
  const initLocationOnceRef = useRef(false)
  const opacityTimerRef = useRef<number | null>(null)
  const [gibsLayer, setGibsLayer] = useState<GibsLayerId>('off')
  const [gibsDate, setGibsDate] = useState<string>(() => getDefaultGibsDate('MODIS_Terra_CorrectedReflectance_TrueColor'))
  const [gibsOpacity, setGibsOpacity] = useState<number>(0.7)
  const [gibsError, setGibsError] = useState<string | null>(null)
  const [singleDateMetrics, setSingleDateMetrics] = useState<SingleDateMetrics | null>(null)
  const [swipePct, setSwipePct] = useState<number | null>(null)

  // Theme toggle
  const toggleTheme = useCallback(() => {
    setIsDark((prev) => !prev)
  }, [])

  // Debounce opacity slider (150ms) so fast slider drags don't flood MapLibre paint updates
  useEffect(() => {
    if (opacityTimerRef.current) window.clearTimeout(opacityTimerRef.current)
    opacityTimerRef.current = window.setTimeout(() => {
      setLayerOpacity(layerOpacityInput)
    }, 150)
    return () => {
      if (opacityTimerRef.current) window.clearTimeout(opacityTimerRef.current)
    }
  }, [layerOpacityInput])

  // Persist authoritative location to URL + localStorage
  useEffect(() => {
    if (!focus) {
      setSearchParams({}, { replace: true })
      return
    }
    saveLastLocation(focus)
    const next = new URLSearchParams()
    next.set('lat', focus.lat.toFixed(4))
    next.set('lng', focus.lng.toFixed(4))
    next.set('r', String(focus.radiusKm))
    next.set('layer', showLst ? 'lst' : 'ndvi')
    next.set('period', String(period).toLowerCase())
    if (focus.name) next.set('name', focus.name)
    setSearchParams(next, { replace: true })
  }, [focus, showLst, period, setSearchParams])

  // Apply authoritative location helper (cancels stale reverse-geocode & weather requests)
  const applyFocusLocation = useCallback(
    (
      lat: number,
      lng: number,
      options?: { radiusKm?: RadiusKm; name?: string | null; skipReverseGeocode?: boolean; source?: 'gps' | 'manual' },
    ) => {
      const seq = ++focusSeqRef.current
      reverseAbortRef.current?.abort()
      const revCtrl = new AbortController()
      reverseAbortRef.current = revCtrl

      const roundedLat = Number(lat.toFixed(4))
      const roundedLng = Number(lng.toFixed(4))
      const nextRadius = options?.radiusKm ?? focus?.radiusKm ?? DEFAULT_RADIUS_KM
      const validPeriods = defaultPeriodsFor(roundedLat, roundedLng)
      setAvailablePeriods(validPeriods)
      setPeriod((prev) => (validPeriods.includes(String(prev).toLowerCase()) ? prev : (validPeriods[0] as Season)))
      setLocationStatus(options?.source === 'gps' ? 'available' : 'manual')
      setUserSelectedLocation(true)
      setFocus({
        lat: roundedLat,
        lng: roundedLng,
        radiusKm: nextRadius,
        name: options?.name ?? null,
      })
      setSelectedUnit(null)
      setClickedWeather(null)
      setLocateNotice(null)
      setResolvedAddress(null)
      setSearchOpen(false)

      // Fetch live Open-Meteo air temp / humidity / AQI for the selected pin (guarded against stale responses)
      void fetchPointWeather(roundedLat, roundedLng)
        .then((w) => {
          if (w && seq === focusSeqRef.current) {
            setClickedWeather({ lat: roundedLat, lng: roundedLng, data: w })
          }
        })
        .catch(() => { })

      if (!options?.name && !options?.skipReverseGeocode) {
        setSearchQuery(`${roundedLat.toFixed(4)}, ${roundedLng.toFixed(4)}`)
        reverseGeocodeDetails(roundedLat, roundedLng, revCtrl.signal)
          .then((details) => {
            if (seq !== focusSeqRef.current || revCtrl.signal.aborted) return
            if (details.display_name) setResolvedAddress(details.display_name)
            const resolved = details.name || details.display_name?.split(',')[0]?.trim() || null
            if (!resolved) return
            setSearchQuery(resolved)
            setFocus((curr) => {
              if (!curr || curr.lat !== roundedLat || curr.lng !== roundedLng || curr.name) return curr
              return { ...curr, name: resolved }
            })
          })
          .catch(() => {
            // reverse geocode is best-effort
          })
      }
    },
    [focus?.radiusKm],
  )

  const handleSelectSearchResult = useCallback(
    (item: SearchLocationResult) => {
      setSearchQuery(item.name)
      setSearchResults([])
      setSearchOpen(false)
      applyFocusLocation(item.lat, item.lon, { name: item.name, skipReverseGeocode: true, source: 'manual' })
      setResolvedAddress(item.display_name || null)
    },
    [applyFocusLocation],
  )

  const handleUseMyLocation = useCallback(async () => {
    setLocating(true)
    setLocationStatus('detecting')
    setLocateNotice(null)

    const outcome = await detectCurrentPosition()
    setLocating(false)

    if (!outcome.ok) {
      setLocationStatus(outcome.code === 'permission_denied' ? 'permission_denied' : 'unavailable')
      setLocateNotice(outcome.message)
      return
    }

    applyFocusLocation(outcome.lat, outcome.lng, { name: null, source: 'gps' })
    if (outcome.accuracy > 1000) {
      setLocateNotice(
        `Detected approximate network location (±${Math.round(outcome.accuracy)} m). Drag the pin or search for street-level precision.`,
      )
    }
  }, [applyFocusLocation])

  // Auto-detect browser location once on initial visit if no URL or saved location exists
  useEffect(() => {
    if (initLocationOnceRef.current) return
    initLocationOnceRef.current = true
    if (focus) return
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setLocationStatus('unavailable')
      return
    }
    handleUseMyLocation()
  }, [focus, handleUseMyLocation])

  // Debounced location search autocomplete (300ms)
  useEffect(() => {
    const q = searchQuery.trim()
    if (q.length < 2) {
      setSearchResults([])
      setSearching(false)
      return
    }
    setSearching(true)
    const timer = window.setTimeout(() => {
      if (searchAbortRef.current) searchAbortRef.current.abort()
      const ctrl = new AbortController()
      searchAbortRef.current = ctrl
      searchLocations(q, ctrl.signal)
        .then((items) => {
          setSearchResults(items)
          setSearchOpen(true)
          setSearching(false)
        })
        .catch((err) => {
          if ((err as Error).name !== 'AbortError') {
            setSearchResults([])
            setSearching(false)
          }
        })
    }, 300)
    return () => window.clearTimeout(timer)
  }, [searchQuery])

  // Fetch H3 units & Stage 1 local summaries when focus or period changes
  useEffect(() => {
    if (!focus) {
      setUnits([])
      setFocusCircle(null)
      setFocusRing(null)
      setLocalSummary(null)
      setLocalHotspots(null)
      setLocalPriority(null)
      setLocalCorrelation(null)
      setLocalTrend(null)
      setPlaceDataError(null)
      return
    }

    const ctrl = new AbortController()
    setLoadingPlaceData(true)
    setPlaceDataError(null)
    setSingleDateMetrics(null)

    const { lat, lng, radiusKm, name } = focus
    const pStr = String(period).toLowerCase()
    setLocalHotspots(null)
    setLocalPriority(null)
    setLocalCorrelation(null)
    setLocalTrend(null)
    setCoolingRecs(null)
    setHoveredCorrPoint(null)

    let pending = 2
    const finishOne = () => {
      pending -= 1
      if (pending <= 0 && !ctrl.signal.aborted) {
        setLoadingPlaceData(false)
      }
    }

    fetchLocalUnits(lat, lng, radiusKm, pStr, name, ctrl.signal, language.toLowerCase())
      .then((unitsRes) => {
        if (ctrl.signal.aborted) return
        setUnits(unitsRes.features ?? [])
        setFocusCircle(unitsRes.circle ?? null)
        setFocusRing(unitsRes.ring ?? null)
        if (unitsRes.focus?.h3_res) setH3Res(unitsRes.focus.h3_res)
      })
      .catch((err) => {
        if ((err as Error)?.name !== 'AbortError') {
          setPlaceDataError(err instanceof Error ? err.message : 'Unable to load local units.')
        }
      })
      .finally(finishOne)

    fetchLocalSummary(lat, lng, radiusKm, pStr, name, ctrl.signal)
      .then((summaryRes) => {
        if (ctrl.signal.aborted || !summaryRes) return
        setLocalSummary(summaryRes)
        if (summaryRes.periods?.length) {
          setAvailablePeriods(summaryRes.periods)
          if (!summaryRes.periods.includes(pStr)) {
            setPeriod(summaryRes.periods[0] as Season)
          }
        }
        if (summaryRes.h3_res) setH3Res(summaryRes.h3_res)
        if (!focus.name && summaryRes.name) {
          setFocus((curr) => (curr && !curr.name ? { ...curr, name: summaryRes.name } : curr))
        }
      })
      .catch((err) => {
        if ((err as Error)?.name !== 'AbortError') {
          setPlaceDataError(err instanceof Error ? err.message : 'Unable to load local summary.')
        }
      })
      .finally(finishOne)

    return () => ctrl.abort()
  }, [focus?.lat, focus?.lng, focus?.radiusKm, period])

  // Fetch Plantation Sustainability Score only after user selects a city/location or a priority zone
  useEffect(() => {
    if (!focus || (!userSelectedLocation && !selectedUnit)) {
      setCoolingRecs(null)
      setLoadingSustainability(false)
      return
    }
    const ctrl = new AbortController()
    setLoadingSustainability(true)
    fetchCoolingRecommendations(
      {
        lat: focus.lat,
        lng: focus.lng,
        radiusKm: focus.radiusKm,
        period: String(period).toLowerCase(),
        name: focus.name,
        zone: selectedUnit ? (selectedUnit.properties as unknown as Record<string, unknown>) : null,
      },
      ctrl.signal,
    )
      .then((res) => {
        if (!ctrl.signal.aborted) {
          setCoolingRecs(res)
          setLoadingSustainability(false)
        }
      })
      .catch(() => {
        if (!ctrl.signal.aborted) setLoadingSustainability(false)
      })
    return () => ctrl.abort()
  }, [focus?.lat, focus?.lng, focus?.radiusKm, focus?.name, period, userSelectedLocation, selectedUnit])

  // Lazy-load secondary tab telemetry without self-aborting concurrent requests
  useEffect(() => {
    if (!focus) return
    const ctrl = new AbortController()
    const { lat, lng, radiusKm } = focus
    const pStr = String(period).toLowerCase()

    if (activeTab === 'hotspots') {
      fetchLocalHotspots(lat, lng, radiusKm, pStr, ctrl.signal)
        .then((res) => {
          if (!ctrl.signal.aborted && res) setLocalHotspots(res)
        })
        .catch(() => {})
    } else if (activeTab === 'priority') {
      fetchLocalPriorityZones(lat, lng, radiusKm, pStr, ctrl.signal)
        .then((res) => {
          if (!ctrl.signal.aborted && res) setLocalPriority(res)
        })
        .catch(() => {})
    } else if (activeTab === 'trend') {
      setLoadingCorrelation(true)
      setLoadingTrend(true)
      fetchLocalCorrelation(lat, lng, radiusKm, pStr, ctrl.signal)
        .then((res) => {
          if (!ctrl.signal.aborted) {
            if (res) setLocalCorrelation(res)
            setLoadingCorrelation(false)
          }
        })
        .catch(() => {
          if (!ctrl.signal.aborted) setLoadingCorrelation(false)
        })
      fetchLocalTrend(lat, lng, radiusKm, pStr, ctrl.signal)
        .then((trendRes) => {
          if (!ctrl.signal.aborted) {
            if (trendRes) setLocalTrend(trendRes)
            setLoadingTrend(false)
          }
        })
        .catch(() => {
          if (!ctrl.signal.aborted) setLoadingTrend(false)
        })
    }

    return () => ctrl.abort()
  }, [activeTab, focus?.lat, focus?.lng, focus?.radiusKm, period])

  // Fetch raster tile metadata ONCE per (focus, period, active base layer) + refresh before expiry
  const activeRasterLayer: 'ndvi' | 'lst' | null = showNdvi ? 'ndvi' : showLst ? 'lst' : null

  useEffect(() => {
    if (!focus || !activeRasterLayer) {
      setGeeTileMeta(null)
      setCogStatus(null)
      setRasterFetching(false)
      return
    }

    const ctrl = new AbortController()
    let refreshTimer: number | null = null
    setRasterFetching(true)

    const loadTileDescriptor = async () => {
      try {
        const res = await fetchLocalTileUrl(focus.lat, focus.lng, focus.radiusKm, period, activeRasterLayer, ctrl.signal)
        if (ctrl.signal.aborted) return
        setGeeTileMeta(res)
        setCogStatus(res?.cog_status ?? null)
        setRasterFetching(false)

        if (res?.expires_at) {
          const msLeft = new Date(res.expires_at).getTime() - Date.now()
          if (msLeft > 120_000) {
            refreshTimer = window.setTimeout(() => {
              if (!ctrl.signal.aborted) void loadTileDescriptor()
            }, msLeft - 90_000)
          }
        }
      } catch (err) {
        if ((err as Error).name !== 'AbortError') {
          setRasterFetching(false)
        }
      }
    }

    void loadTileDescriptor()
    return () => {
      ctrl.abort()
      if (refreshTimer) window.clearTimeout(refreshTimer)
    }
  }, [focus?.lat, focus?.lng, focus?.radiusKm, period, activeRasterLayer])

  // Poll COG status while backend prepares a fast local COG
  useEffect(() => {
    const placeKey = geeTileMeta?.place_key
    if (!focus || !activeRasterLayer || !placeKey || cogStatus !== 'preparing') return

    const ctrl = new AbortController()
    const timer = window.setInterval(() => {
      fetchCogStatus(placeKey, String(period).toLowerCase(), ctrl.signal)
        .then((statusRes) => {
          if (!statusRes || ctrl.signal.aborted) return
          if (statusRes.cog_status !== 'preparing') {
            setCogStatus(statusRes.cog_status)
            if (statusRes.cog_status === 'ready') {
              fetchLocalTileUrl(focus.lat, focus.lng, focus.radiusKm, period, activeRasterLayer, ctrl.signal)
                .then((updated) => {
                  if (!ctrl.signal.aborted && updated?.tile_url) {
                    setGeeTileMeta(updated)
                  }
                })
                .catch(() => { })
            }
          }
        })
        .catch(() => { })
    }, 4000)

    return () => {
      ctrl.abort()
      window.clearInterval(timer)
    }
  }, [focus?.lat, focus?.lng, focus?.radiusKm, period, activeRasterLayer, geeTileMeta?.place_key, cogStatus])

  // Dev mode tile metrics poll (only while loading/fetching, throttled to 15s)
  useEffect(() => {
    if (!import.meta.env.DEV) return
    const ctrl = new AbortController()
    const pull = () => {
      fetchTileMetrics(ctrl.signal)
        .then((m) => {
          if (m) setBackendTileMetrics(m)
        })
        .catch(() => { })
    }
    pull()
    if (!loadingPlaceData && !rasterFetching) {
      return () => ctrl.abort()
    }
    const id = window.setInterval(pull, 15000)
    return () => {
      ctrl.abort()
      window.clearInterval(id)
    }
  }, [loadingPlaceData, rasterFetching])

  // Base layer switches (mutually exclusive NDVI / LST, both can also be off)
  const toggleNdviLayer = useCallback((next: boolean) => {
    setShowNdvi(next)
    if (next) setShowLst(false)
  }, [])

  const toggleLstLayer = useCallback((next: boolean) => {
    setShowLst(next)
    if (next) setShowNdvi(false)
  }, [])

  // Click live weather handler
  const handleClickLiveWeather = useCallback(async (lat: number, lng: number): Promise<PointWeatherData | null> => {
    const data = await fetchPointWeather(lat, lng)
    if (data) setClickedWeather({ lat, lng, data })
    return data
  }, [])

  // Draw analysis handler
  const handleDrawnGeometry = useCallback(
    async (geometry: GeoJsonPolygon) => {
      setAnalyzingDraw(true)
      setAnalysisError(null)
      setDrawMode('none')
      try {
        const result = await analyzeDrawnArea(geometry, String(period).toLowerCase(), language)
        setAnalysisResult(result)
        setActiveTab('overview')
      } catch (err) {
        setAnalysisError(err instanceof Error ? err.message : 'Unable to analyze drawn geometry.')
      } finally {
        setAnalyzingDraw(false)
      }
    },
    [period, language],
  )

  // Download local Stage 1 JSON report
  const handleDownloadReport = useCallback(() => {
    if (!focus) return
    const payload = {
      generated_at: new Date().toISOString(),
      focus,
      period,
      units_count: units.length,
      h3_res: h3Res,
      summary: localSummary,
      units_sample: units.slice(0, 20),
    }
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `chhaya-${(focus.name || 'location').toLowerCase().replace(/[^a-z0-9]+/g, '-')}-r${focus.radiusKm}km.json`
    a.click()
    URL.revokeObjectURL(url)
  }, [focus, period, units, h3Res, localSummary])

  const rasterLayerKey =
    focus && activeRasterLayer && geeTileMeta?.tile_url
      ? `${geeTileMeta.place_key || geeTileMeta.cache_key || `${focus.lat}_${focus.lng}_${focus.radiusKm}`}:${String(period).toLowerCase()}:${activeRasterLayer}:${geeTileMeta.cog_status || 'gee'}`
      : null

  const hotspotItems = useMemo(() => {
    if (localHotspots?.items?.length) {
      return localHotspots.items.map((item, idx) => {
        const unitId = String(item.id ?? item.h3_index ?? '')
        const unit = units.find((u) => u.properties.id === unitId)
        return {
          id: unitId || String(idx),
          name: unit?.properties.name ?? String(item.name ?? `Cell ${idx + 1}`),
          secondary_label: unit?.properties.secondary_label ?? null,
          valueLabel: item.lst_celsius !== undefined && item.lst_celsius !== null ? `${Number(item.lst_celsius).toFixed(1)} °C` : '--',
          pct: item.lst_celsius !== undefined && item.lst_celsius !== null ? Math.min(100, Math.max(10, Math.round((Number(item.lst_celsius) - 25) * 4))) : 0,
        }
      })
    }
    return units
      .filter((u) => u.properties.hotspot && u.properties.lst_celsius != null)
      .sort((a, b) => Number(b.properties.lst_celsius ?? 0) - Number(a.properties.lst_celsius ?? 0))
      .slice(0, 5)
      .map((u) => ({
        id: u.properties.id,
        name: u.properties.name,
        secondary_label: u.properties.secondary_label ?? null,
        valueLabel: `${Number(u.properties.lst_celsius).toFixed(1)} °C`,
        pct: Math.min(100, Math.max(10, Math.round((Number(u.properties.lst_celsius) - 25) * 4))),
      }))
  }, [localHotspots, units])

  const priorityItems = useMemo(() => {
    if (localPriority?.items?.length) {
      return localPriority.items.map((item, idx) => {
        const score = item.priority_score !== undefined && item.priority_score !== null ? Math.round(Number(item.priority_score)) : 0
        const unitId = String(item.id ?? item.h3_index ?? '')
        const unit = units.find((u) => u.properties.id === unitId)
        return {
          id: unitId || String(idx),
          name: unit?.properties.name ?? String(item.name ?? `Zone ${idx + 1}`),
          secondary_label: unit?.properties.secondary_label ?? null,
          valueLabel: score > 0 ? `${score}/100` : '--',
          pct: Math.min(100, Math.max(0, score)),
        }
      })
    }
    return units
      .filter((u) => u.properties.priority_score != null)
      .sort((a, b) => Number(b.properties.priority_score ?? 0) - Number(a.properties.priority_score ?? 0))
      .slice(0, 5)
      .map((u) => {
        const score = Math.round(Number(u.properties.priority_score ?? 0))
        return {
          id: u.properties.id,
          name: u.properties.name,
          secondary_label: u.properties.secondary_label ?? null,
          valueLabel: score > 0 ? `${score}/100` : '--',
          pct: Math.min(100, Math.max(0, score)),
        }
      })
  }, [localPriority, units])

  const renderSearchBox = (compact = false) => (
    <div className="relative">
      <div className="inset-field flex items-center gap-2 rounded-[14px] px-3 py-2">
        <Search size={14} className="shrink-0 text-[var(--ink-2)]" />
        <input
          type="text"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          onFocus={() => {
            if (searchResults.length > 0) setSearchOpen(true)
          }}
          placeholder="Search any city, suburb, town, or village..."
          aria-label="Search any place worldwide"
          className={`w-full bg-transparent text-[var(--ink)] placeholder:text-[var(--ink-2)] focus:outline-none ${compact ? 'text-[12px]' : 'text-[12.5px]'}`}
        />
        {searchQuery && (
          <button
            type="button"
            onClick={() => {
              setSearchQuery('')
              setSearchResults([])
              setSearchOpen(false)
            }}
            aria-label="Clear search"
            className="text-[var(--ink-2)] hover:text-[var(--ink)]"
          >
            <X size={13} />
          </button>
        )}
      </div>

      {searchOpen && (searching || searchResults.length > 0) && (
        <div className="explore-panel absolute left-0 right-0 top-[calc(100%+6px)] z-50 max-h-56 overflow-y-auto rounded-[14px] p-1.5 shadow-lg">
          {searching ? (
            <div className="px-3 py-2 text-[11.5px] text-[var(--ink-2)]">Searching worldwide places...</div>
          ) : (
            searchResults.map((item, idx) => (
              <button
                key={`${item.lat}-${item.lon}-${idx}`}
                type="button"
                onClick={() => handleSelectSearchResult(item)}
                className="flex w-full items-start gap-2 rounded-[10px] px-2.5 py-2 text-left transition-colors hover:bg-[var(--surface-2)]"
              >
                <MapPin size={13} className="mt-0.5 shrink-0 text-[var(--accent)]" />
                <div className="min-w-0">
                  <div className="truncate text-[12px] font-semibold text-[var(--ink)]">{item.name}</div>
                  <div className="truncate text-[10.5px] text-[var(--ink-2)]">{item.display_name}</div>
                </div>
              </button>
            ))
          )}
        </div>
      )}
    </div>
  )

  const renderRightPanelContent = () => {
    if (!focus) {
      return (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 px-4 py-8 text-center">
          <div className="flex h-12 w-12 items-center justify-center rounded-full bg-[var(--surface-2)] text-[var(--accent)]">
            <Compass size={22} />
          </div>
          <h3 className="font-display text-[17px] font-semibold text-[var(--ink)]">Pick a place to begin</h3>
          <p className="text-[12.5px] leading-relaxed text-[var(--ink-2)]">
            Search any location, tap &ldquo;Use my location&rdquo;, or click anywhere on the map to generate H3 analysis units and satellite diagnostics around that point.
          </p>
        </div>
      )
    }

    return (
      <>
        {/* Place header */}
        <div className="border-b border-[var(--line)] px-4 pb-3 pt-4">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-[0.14em] text-[var(--ink-2)]">
                <MapPin size={11} className="text-[var(--accent)]" />
                <span>Focused Area</span>
              </div>
              <h2 className="font-display mt-0.5 truncate text-[19px] font-semibold text-[var(--ink)]">
                {focus.name || `${focus.lat.toFixed(4)}, ${focus.lng.toFixed(4)}`}
              </h2>
              {resolvedAddress && (
                <p className="mt-0.5 line-clamp-2 text-[11px] leading-snug text-[var(--ink-2)]">
                  {resolvedAddress}
                </p>
              )}
              {localSummary?.suburb_name && (
                <p className="text-[11px] font-medium text-[var(--ink-2)]">
                  Area: {localSummary.suburb_name}
                </p>
              )}
              <p className="mt-0.5 text-[11px] tabular-nums text-[var(--ink-2)]">
                {focus.lat.toFixed(4)}, {focus.lng.toFixed(4)} · {focus.radiusKm} km radius · H3 res {h3Res} ({units.length} units)
              </p>
            </div>
            {localSummary?.meta?.confidence && !localSummary?.water_dominated && (
              <div className="flex shrink-0 flex-col items-end gap-1">
                <span className="rounded-full border border-[var(--line)] bg-[var(--surface-2)] px-2 py-0.5 text-[10px] font-medium text-[var(--ink-2)]">
                  NDVI: {localSummary.meta.confidence}
                </span>
                {localSummary.meta.lst_confidence && (
                  <span className="rounded-full border border-[var(--line)] bg-[var(--surface-2)] px-2 py-0.5 text-[10px] font-medium text-[var(--ink-2)]">
                    LST: {localSummary.meta.lst_confidence}
                  </span>
                )}
              </div>
            )}
          </div>

          {localSummary?.water_dominated && (
            <div className="mt-2 rounded-[10px] border border-sky-500/35 bg-sky-500/10 px-2.5 py-2 text-[11.5px] leading-relaxed text-[var(--ink)]">
              <span className="font-semibold">Mostly water</span> — {localSummary.notice || 'Water covers over 80% of this circle.'}
            </div>
          )}

          {placeDataError && (
            <div className="mt-2 rounded-[10px] border border-[var(--heat)]/30 bg-[var(--heat)]/10 px-2.5 py-1.5 text-[11px] text-[var(--ink)]">
              {placeDataError}
            </div>
          )}

          {/* Panel tabs */}
          <div className="mt-3">
            <SegmentedControl
              ariaLabel="Analysis panel sections"
              value={activeTab}
              onChange={(val) => setActiveTab(val as PanelTab)}
              options={[
                { value: 'overview', label: 'Overview' },
                { value: 'hotspots', label: 'Hotspots' },
                { value: 'priority', label: 'Priority' },
                { value: 'trend', label: 'Trend' },
              ]}
            />
          </div>
        </div>

        {/* Tab body */}
        <div className="flex-1 space-y-3 overflow-y-auto p-4">
          {activeTab === 'overview' && (
            <>
              <div className="inset-field flex items-center justify-between gap-3 rounded-[16px] p-3">
                {localSummary?.health_score !== null && localSummary?.health_score !== undefined ? (
                  <ScoreRing
                    score={localSummary.health_score}
                    label="Area Canopy & Heat Score"
                  />
                ) : (
                  <div className="flex items-center gap-3">
                    <div className={`relative flex h-14 w-14 shrink-0 items-center justify-center rounded-full border-2 border-dashed ${loadingPlaceData ? 'border-[var(--accent)]' : 'border-[var(--line)]'} text-[14px] font-semibold text-[var(--ink-2)]`}>
                      {loadingPlaceData && (
                        <span className="absolute inset-[-2px] animate-spin rounded-full border-2 border-transparent border-t-[var(--accent)]" />
                      )}
                      <span>{loadingPlaceData ? '…' : '--'}</span>
                    </div>
                    <div>
                      <div className="text-[12.5px] font-semibold text-[var(--ink)]">Area Canopy &amp; Heat Score</div>
                      <div className="text-[11px] text-[var(--ink-2)]">
                        {loadingPlaceData
                          ? 'Fetching live Sentinel-2, Landsat & H3 data...'
                          : `${units.length} H3 units mapped · Awaiting satellite summary`}
                      </div>
                    </div>
                  </div>
                )}
              </div>

              {/* Plantation Sustainability Score Card (shown only after city or zone selection) */}
              {(userSelectedLocation || selectedUnit) ? (
                <div className="inset-field space-y-2 rounded-[16px] p-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-semibold uppercase tracking-[0.12em] text-[var(--ink-2)]">
                      {selectedUnit ? `Sustainability · ${selectedUnit.properties.name}` : 'Plantation Sustainability'}
                    </span>
                    {coolingRecs && (
                      <span
                        className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${
                          coolingRecs.plantation_suitability_score >= 65
                            ? 'border-[var(--accent)]/35 bg-[var(--accent)]/12 text-[var(--accent)]'
                            : coolingRecs.plantation_suitability_score >= 40
                              ? 'border-amber-500/35 bg-amber-500/12 text-amber-700 dark:text-amber-300'
                              : 'border-[var(--heat)]/35 bg-[var(--heat)]/12 text-[var(--heat)]'
                        }`}
                      >
                        {coolingRecs.plantation_suitability_score >= 65
                          ? 'Sustainable'
                          : coolingRecs.plantation_suitability_score >= 40
                            ? 'Constrained'
                            : 'Use Alternatives'}
                      </span>
                    )}
                  </div>

                  {loadingSustainability && !coolingRecs ? (
                    <div className="space-y-1.5">
                      <div className="h-4 w-24 animate-pulse rounded bg-[var(--line)]/50" />
                      <div className="h-3 w-full animate-pulse rounded bg-[var(--line)]/40" />
                    </div>
                  ) : coolingRecs ? (
                    <>
                      <div className="flex items-baseline justify-between gap-2">
                        <div className="text-xl font-bold tabular-nums text-[var(--ink)]">
                          {coolingRecs.plantation_suitability_score}
                          <span className="text-[11.5px] font-normal text-[var(--ink-2)]"> / 100</span>
                        </div>
                        <span className="text-[10.5px] tabular-nums text-[var(--ink-2)]">
                          {coolingRecs.measured_inputs.open_spaces.plantable_ha.toFixed(1)} ha open
                          {coolingRecs.measured_inputs.land_cover.built_up_pct != null
                            ? ` · ${coolingRecs.measured_inputs.land_cover.built_up_pct.toFixed(0)}% built`
                            : ''}
                        </span>
                      </div>
                      <p className="text-[11px] leading-snug text-[var(--ink-2)]">
                        {coolingRecs.plantation_suitability_score >= 65
                          ? 'Suitable for ground-level tree plantation based on unbuilt land & moisture.'
                          : coolingRecs.plantation_suitability_score >= 40
                            ? 'Partially suitable; pair targeted tree planting with cool roofs or shade corridors.'
                            : 'Limited ground space for planting — prioritize cool roofs, rooftop gardens & shade corridors.'}
                      </p>
                      <Link
                        to={`/priority-zones?lat=${focus.lat.toFixed(4)}&lng=${focus.lng.toFixed(4)}&r=${focus.radiusKm}&period=${encodeURIComponent(String(period).toLowerCase())}${focus.name ? `&name=${encodeURIComponent(focus.name)}` : ''}#ai-cooling-recommendations`}
                        className="inline-flex items-center gap-1 text-[11px] font-semibold text-[var(--accent)] hover:underline"
                      >
                        <Sparkles size={11} />
                        <span>View AI cooling alternatives</span>
                        <ChevronRight size={12} />
                      </Link>
                    </>
                  ) : (
                    <p className="text-[11px] text-[var(--ink-2)]">Suitability assessment unavailable for this area.</p>
                  )}
                </div>
              ) : (
                <div className="inset-field rounded-[14px] p-3 text-[11.5px] text-[var(--ink-2)]">
                  Search a city, click on the map, or select a priority zone to view its{' '}
                  <strong className="text-[var(--ink)]">Plantation Sustainability</strong> score.
                </div>
              )}

              <div className="grid grid-cols-2 gap-2.5">
                <StatCard
                  label="Mean NDVI"
                  value={localSummary?.ndvi_mean !== null && localSummary?.ndvi_mean !== undefined ? localSummary.ndvi_mean.toFixed(3) : '--'}
                  delta={localSummary?.ndvi_mean == null ? (loadingPlaceData ? 'Loading...' : 'Unavailable') : 'Sentinel-2 10m'}
                  trend="up"
                />
                <StatCard
                  label="Overpass LST (~10:30)"
                  value={localSummary?.lst_mean !== null && localSummary?.lst_mean !== undefined ? `${localSummary.lst_mean.toFixed(1)} °C` : '--'}
                  delta={localSummary?.lst_mean == null ? (loadingPlaceData ? 'Loading...' : 'Unavailable') : 'Surface temp at overpass'}
                  trend="down"
                />
                <StatCard
                  label="Tree Cover"
                  value={localSummary?.tree_cover_pct !== null && localSummary?.tree_cover_pct !== undefined ? `${localSummary.tree_cover_pct.toFixed(1)}%` : '--'}
                  delta={`Goal ${localSummary?.tree_cover_goal_pct ?? 30}%`}
                  trend="up"
                />
                <StatCard
                  label="Hotspot Share"
                  value={localSummary?.hotspot_share !== null && localSummary?.hotspot_share !== undefined ? `${(localSummary.hotspot_share * 100).toFixed(0)}%` : '--'}
                  delta={`vs ${focus.radiusKm * 2} km ring`}
                  trend="down"
                />
              </div>

              {localSummary?.vs_surroundings && (
                <div className="inset-field rounded-[14px] p-3 text-[11.5px] leading-relaxed text-[var(--ink-2)]">
                  <div className="mb-1 text-[10px] font-semibold uppercase tracking-[0.14em] text-[var(--ink-2)]">
                    Surrounding Ring Comparison ({localSummary.vs_surroundings.ring_radius_km ?? focus.radiusKm * 2} km)
                  </div>
                  <p className="text-[var(--ink)]">{localSummary.vs_surroundings.note || 'Ring comparison queued for Stage 2.'}</p>
                </div>
              )}

              {selectedUnit && (
                <div className="explore-panel rounded-[14px] border border-[var(--accent)]/35 p-3">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="text-[10px] font-semibold uppercase tracking-[0.14em] text-[var(--accent)]">
                        Selected H3 Unit
                      </div>
                      <div className="mt-0.5 text-[13.5px] font-semibold text-[var(--ink)]">
                        {selectedUnit.properties.name}
                      </div>
                      <div className="mt-0.5 text-[11px] tabular-nums text-[var(--ink-2)]">
                        {selectedUnit.properties.distance_km !== undefined
                          ? `${selectedUnit.properties.distance_km.toFixed(1)} km ${selectedUnit.properties.direction ?? ''}`.trim()
                          : ''}{' '}
                        · {selectedUnit.properties.h3_index || selectedUnit.properties.id}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setSelectedUnit(null)}
                      aria-label="Clear selected unit"
                      className="text-[var(--ink-2)] hover:text-[var(--ink)]"
                    >
                      <X size={13} />
                    </button>
                  </div>
                </div>
              )}

              {clickedWeather && (
                <div className="inset-field rounded-[14px] p-3">
                  <div className="flex items-center justify-between text-[10px] font-semibold uppercase tracking-[0.14em]">
                    <span className="text-[var(--accent)]">Live now · Open-Meteo</span>
                    <span className="tabular-nums text-[var(--ink-2)]">
                      {clickedWeather.data.fetched_at
                        ? new Date(clickedWeather.data.fetched_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
                        : ''}
                    </span>
                  </div>
                  <div className="mt-2 grid grid-cols-3 gap-2 text-center">
                    <div>
                      <div className="text-[14px] font-semibold tabular-nums text-[var(--ink)]">
                        {clickedWeather.data.air_temp_celsius !== null ? `${clickedWeather.data.air_temp_celsius.toFixed(1)}°C` : '--'}
                      </div>
                      <div className="text-[10px] text-[var(--ink-2)]">Air temp</div>
                    </div>
                    <div>
                      <div className="text-[14px] font-semibold tabular-nums text-[var(--ink)]">
                        {clickedWeather.data.humidity_pct !== null ? `${Math.round(clickedWeather.data.humidity_pct)}%` : '--'}
                      </div>
                      <div className="text-[10px] text-[var(--ink-2)]">Humidity</div>
                    </div>
                    <div>
                      <div className="text-[14px] font-semibold tabular-nums text-[var(--ink)]">
                        {clickedWeather.data.aqi !== null ? clickedWeather.data.aqi : '--'}
                      </div>
                      <div className="text-[10px] text-[var(--ink-2)]">US AQI</div>
                    </div>
                  </div>
                </div>
              )}

              {(analyzingDraw || analysisError || analysisResult) && (
                <div className="explore-panel rounded-[14px] border border-[var(--accent)]/35 p-3 text-[12px]">
                  <div className="flex items-center justify-between gap-2">
                    <span className="flex items-center gap-1.5 font-semibold text-[var(--ink)]">
                      <Sparkles size={13} className="text-[var(--accent)]" />
                      Custom Area Analysis ({language})
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setAnalysisResult(null)
                        setAnalysisError(null)
                      }}
                      aria-label="Close drawn analysis"
                      className="text-[var(--ink-2)] hover:text-[var(--ink)]"
                    >
                      <X size={13} />
                    </button>
                  </div>
                  {analyzingDraw && <p className="mt-2 text-[11.5px] text-[var(--ink-2)]">Computing satellite stats over drawn polygon...</p>}
                  {analysisError && <p className="mt-2 text-[11.5px] text-[var(--heat)]">{analysisError}</p>}
                  {analysisResult && (
                    <div className="mt-2 space-y-1.5 text-[11.5px]">
                      <div className="font-semibold text-[var(--ink)]">{analysisResult.interpretation.headline}</div>
                      <p className="leading-relaxed text-[var(--ink-2)]">{analysisResult.interpretation.summary}</p>
                      <div className="grid grid-cols-2 gap-2 pt-1 tabular-nums text-[11px]">
                        <span>Area: {analysisResult.measured.area_ha.toFixed(1)} ha</span>
                        <span>Mean NDVI: {analysisResult.measured.ndvi.mean.toFixed(2)}</span>
                        <span>Mean LST: {analysisResult.measured.lst.mean.toFixed(1)} °C</span>
                        <span>Trees needed: {analysisResult.measured.planting_potential.trees_needed}</span>
                      </div>
                    </div>
                  )}
                </div>
              )}

              <div className="flex items-center justify-between gap-2 pt-1">
                <NeoButton onClick={handleDownloadReport} className="w-full justify-center text-[12px]">
                  <Download size={13} />
                  <span>Download area JSON</span>
                </NeoButton>
              </div>

              <VerifySourcesCard
                lat={focus?.lat ?? null}
                lng={focus?.lng ?? null}
                radiusKm={focus?.radiusKm ?? 3}
                period={String(period)}
                placeName={focus?.name}
                imageDates={
                  localSummary?.meta?.image_dates && !Array.isArray(localSummary.meta.image_dates)
                    ? localSummary.meta.image_dates
                    : geeTileMeta?.image_dates ?? null
                }
                sceneCount={localSummary?.meta?.scene_count ?? geeTileMeta?.scene_count ?? null}
                satellites={localSummary?.meta?.satellites}
                singleDate={singleDateMetrics?.date ?? null}
                singleSceneIds={singleDateMetrics?.scene_ids}
                singleCollection={singleDateMetrics?.collection ?? null}
                gibsDate={gibsLayer !== 'off' ? gibsDate : null}
              />

              <IsoTerrainPreview is3D={mode3D} onOpen3D={() => setMode3D((v) => !v)} />
            </>
          )}

          {activeTab === 'hotspots' && (
            <div className="space-y-3">
              <div>
                <div className="mb-1.5 flex items-center justify-between">
                  <span className="text-[10.5px] font-semibold uppercase tracking-[0.14em] text-[var(--ink-2)]">Hot spots near you</span>
                  <span className="text-[10.5px] text-[var(--ink-2)]">{hotspotItems.length} shown</span>
                </div>
                {hotspotItems.length > 0 ? (
                  <RankedList
                    items={hotspotItems}
                    onSelect={(id) => {
                      const found = units.find((u) => u.properties.id === id)
                      if (found) setSelectedUnit(found)
                    }}
                  />
                ) : (
                  <div className="inset-field rounded-[14px] p-3.5 text-[12px] leading-relaxed text-[var(--ink-2)]">
                    <div className="mb-1 flex items-center gap-1.5 font-semibold text-[var(--ink)]">
                      <Flame size={14} className="text-[var(--heat)]" />
                      <span>No clear hotspots in this area</span>
                    </div>
                    <p>{localHotspots?.note || 'No H3 units met both criteria (LST ≥ mean + 1 SD and NDVI < median).'}</p>
                  </div>
                )}
              </div>

              {units.some((u) => u.properties.mean_ndvi !== null) && (
                <div>
                  <div className="mb-1.5 text-[10.5px] font-semibold uppercase tracking-[0.14em] text-[var(--ink-2)]">
                    Least green nearby
                  </div>
                  <RankedList
                    items={[...units]
                      .filter((u) => u.properties.mean_ndvi !== null)
                      .sort((a, b) => (a.properties.mean_ndvi ?? 9) - (b.properties.mean_ndvi ?? 9))
                      .slice(0, 5)
                      .map((u) => ({
                        id: u.properties.id,
                        name: u.properties.name,
                        secondary_label: u.properties.secondary_label ?? null,
                        valueLabel: `NDVI ${(u.properties.mean_ndvi ?? 0).toFixed(2)}`,
                        pct: Math.max(5, Math.min(100, Math.round((1 - (u.properties.mean_ndvi ?? 0)) * 80))),
                      }))}
                    onSelect={(id) => {
                      const found = units.find((u) => u.properties.id === id)
                      if (found) setSelectedUnit(found)
                    }}
                  />
                </div>
              )}
            </div>
          )}

          {activeTab === 'priority' && (
            <div className="space-y-3">
              {selectedUnit && coolingRecs && (
                <div className="inset-field space-y-1.5 rounded-[14px] p-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-[11px] font-semibold text-[var(--ink)]">
                      {selectedUnit.properties.name} · Sustainability
                    </span>
                    <span className="text-[11px] font-bold tabular-nums text-[var(--accent)]">
                      {coolingRecs.plantation_suitability_score}/100
                    </span>
                  </div>
                  <p className="text-[11px] text-[var(--ink-2)]">
                    {coolingRecs.plantation_suitability_score >= 65
                      ? 'Sustainable for ground plantation.'
                      : coolingRecs.plantation_suitability_score >= 40
                        ? 'Moderately constrained — combine with cool roofs/shade.'
                        : 'Limited ground space — prioritize alternative cooling.'}
                  </p>
                </div>
              )}
              {priorityItems.length > 0 ? (
                <RankedList items={priorityItems} onSelect={(id) => {
                  const found = units.find((u) => u.properties.id === id)
                  if (found) setSelectedUnit(found)
                }} />
              ) : (
                <div className="inset-field rounded-[14px] p-3.5 text-[12px] leading-relaxed text-[var(--ink-2)]">
                  <div className="mb-1 flex items-center gap-1.5 font-semibold text-[var(--ink)]">
                    <Trees size={14} className="text-[var(--accent)]" />
                    <span>Plantation Zones</span>
                  </div>
                  <p>{localPriority?.note || 'Plantable-land masking (ESA WorldCover + buildings/roads) and priority scoring will be computed in Stage 4.'}</p>
                </div>
              )}
              <Link
                to={`/priority-zones${focus ? `?lat=${focus.lat.toFixed(4)}&lng=${focus.lng.toFixed(4)}&r=${focus.radiusKm}&period=${encodeURIComponent(String(period).toLowerCase())}${focus.name ? `&name=${encodeURIComponent(focus.name)}` : ''}` : ''}`}
                className="neo-btn flex w-full items-center justify-between rounded-[14px] px-3.5 py-2.5 text-[12px] font-medium text-[var(--ink)]"
              >
                <span>Open Plantation Zone view</span>
                <ChevronRight size={14} />
              </Link>
              <Link
                to={`/priority-zones${focus ? `?lat=${focus.lat.toFixed(4)}&lng=${focus.lng.toFixed(4)}&r=${focus.radiusKm}&period=${encodeURIComponent(String(period).toLowerCase())}${focus.name ? `&name=${encodeURIComponent(focus.name)}` : ''}` : ''}#ai-cooling-recommendations`}
                className="neo-btn-accent flex w-full items-center justify-between rounded-[14px] px-3.5 py-2.5 text-[12px] font-semibold"
              >
                <span className="flex items-center gap-1.5">
                  <Sparkles size={13} />
                  <span>AI-Powered Cooling Recommendations</span>
                </span>
                <ChevronRight size={14} />
              </Link>
            </div>
          )}

          {activeTab === 'trend' && (
            <div className="space-y-3">
              {loadingCorrelation && !localCorrelation ? (
                <div className="inset-field space-y-2 rounded-[14px] p-3">
                  <div className="h-3.5 w-2/3 animate-pulse rounded bg-[var(--line)]/60" />
                  <div className="h-24 w-full animate-pulse rounded-[10px] bg-[var(--line)]/35" />
                  <p className="text-[11px] text-[var(--ink-2)]">Computing H3 NDVI vs Overpass LST regression...</p>
                </div>
              ) : localCorrelation && localCorrelation.points.length >= 3 ? (
                <div className="inset-field rounded-[14px] p-3">
                  <div className="mb-1.5 flex items-center justify-between text-[11px]">
                    <span className="font-semibold text-[var(--ink)]">NDVI vs Overpass LST</span>
                    <span className="tabular-nums text-[var(--ink-2)]">
                      r={localCorrelation.r?.toFixed(2) ?? '--'} · R²={localCorrelation.r_squared?.toFixed(2) ?? '--'}
                    </span>
                  </div>

                  {/* Interactive readout */}
                  <div className="mb-1.5 flex items-center justify-between gap-2 rounded-[8px] bg-[var(--surface)] px-2.5 py-1 text-[10.5px] tabular-nums">
                    {hoveredCorrPoint ? (
                      <>
                        <span className="truncate font-semibold text-[var(--ink)]">{hoveredCorrPoint.name}</span>
                        <span className="shrink-0 text-[var(--accent)]">NDVI {hoveredCorrPoint.ndvi.toFixed(2)}</span>
                        <span className="shrink-0 font-semibold text-[var(--heat)]">
                          {hoveredCorrPoint.lst.toFixed(1)} °C
                        </span>
                      </>
                    ) : (
                      <span className="text-[var(--ink-2)]">Hover or click any point to inspect H3 unit</span>
                    )}
                  </div>

                  {(() => {
                    const pts = localCorrelation.points as Array<{
                      id: string
                      name: string
                      ndvi: number
                      lst: number
                      hotspot?: boolean
                    }>
                    const xs = pts.map((p) => p.ndvi)
                    const ys = pts.map((p) => p.lst)
                    const minX = Math.min(...xs)
                    const maxX = Math.max(...xs)
                    const minY = Math.min(...ys)
                    const maxY = Math.max(...ys)
                    const sx = (x: number) => 26 + ((x - minX) / (maxX - minX || 1)) * 240
                    const sy = (y: number) => 102 - ((y - minY) / (maxY - minY || 1)) * 86
                    const tr = localCorrelation.trend as { slope?: number; intercept?: number } | null
                    const clampY = (y: number) => Math.max(12, Math.min(104, y))
                    return (
                      <svg
                        viewBox="0 0 280 120"
                        className="w-full overflow-visible"
                        onMouseLeave={() => setHoveredCorrPoint(null)}
                      >
                        <line x1="26" y1="102" x2="268" y2="102" stroke="var(--line)" strokeWidth="1" />
                        <line x1="26" y1="14" x2="26" y2="102" stroke="var(--line)" strokeWidth="1" />

                        {/* Y-axis LST labels */}
                        <text x="22" y="18" fontSize="8" textAnchor="end" fill="var(--heat)" className="font-mono">
                          {maxY.toFixed(0)}°
                        </text>
                        <text x="22" y="102" fontSize="8" textAnchor="end" fill="var(--ink-2)" className="font-mono">
                          {minY.toFixed(0)}°
                        </text>

                        {/* X-axis NDVI labels */}
                        <text x="26" y="114" fontSize="8" fill="var(--ink-2)" className="font-mono">
                          {minX.toFixed(2)}
                        </text>
                        <text x="266" y="114" fontSize="8" textAnchor="end" fill="var(--accent)" className="font-mono">
                          NDVI {maxX.toFixed(2)}
                        </text>

                        {pts.slice(0, 180).map((p, idx) => {
                          const active = hoveredCorrPoint?.id === p.id
                          return (
                            <circle
                              key={p.id || idx}
                              cx={sx(p.ndvi)}
                              cy={sy(p.lst)}
                              r={active ? 4.4 : p.hotspot ? 3 : 2.1}
                              fill={p.hotspot ? 'var(--heat)' : 'var(--accent)'}
                              fillOpacity={active ? 1 : p.hotspot ? 0.9 : 0.65}
                              stroke={active ? 'var(--ink)' : 'none'}
                              strokeWidth={active ? 1 : 0}
                              className="cursor-pointer"
                              onMouseEnter={() => setHoveredCorrPoint(p)}
                              onClick={() => {
                                const found = units.find((u) => u.properties.id === p.id)
                                if (found) setSelectedUnit(found)
                              }}
                            />
                          )
                        })}
                        {tr?.slope !== undefined && tr?.intercept !== undefined && (
                          <line
                            x1={sx(minX)}
                            y1={clampY(sy(tr.slope * minX + tr.intercept))}
                            x2={sx(maxX)}
                            y2={clampY(sy(tr.slope * maxX + tr.intercept))}
                            stroke="var(--ink)"
                            strokeWidth="1.4"
                            strokeDasharray="4 3"
                          />
                        )}
                      </svg>
                    )
                  })()}
                  {localCorrelation.note && (
                    <p className="mt-1.5 text-[11px] leading-relaxed text-[var(--ink-2)]">{localCorrelation.note}</p>
                  )}
                </div>
              ) : null}

              {loadingTrend && !localTrend ? (
                <div className="inset-field space-y-2 rounded-[14px] p-3.5 text-[12px] text-[var(--ink-2)]">
                  <div className="h-3.5 w-1/2 animate-pulse rounded bg-[var(--line)]/60" />
                  <div className="h-24 w-full animate-pulse rounded-[10px] bg-[var(--line)]/35" />
                  <p className="text-[11px]">Loading 12-month MODIS Terra LST &amp; Sentinel-2 NDVI series...</p>
                </div>
              ) : localTrend?.available && localTrend.points.length > 0 ? (
                <TrendChart data={localTrend.points} />
              ) : (
                <div className="inset-field rounded-[14px] p-3.5 text-[12px] leading-relaxed text-[var(--ink-2)]">
                  <div className="mb-1 flex items-center gap-1.5 font-semibold text-[var(--ink)]">
                    <Activity size={14} className="text-[var(--accent)]" />
                    <span>12-Month MODIS / S2 Trend</span>
                  </div>
                  <p>{localTrend?.note || 'Insufficient cloud-free monthly satellite observations for this location.'}</p>
                </div>
              )}
            </div>
          )}
        </div>
      </>
    )
  }

  return (
    <div className="relative h-screen w-screen overflow-hidden bg-[var(--bg)] font-sans text-[var(--ink)]">
      {/* Full-viewport interactive map */}
      <ExploreMap
        focus={focus}
        units={units}
        circle={focusCircle}
        ring={focusRing}
        selectedUnit={selectedUnit}
        onSelectUnit={setSelectedUnit}
        onPickLocation={(lat, lng) => applyFocusLocation(lat, lng)}
        mode3D={mode3D}
        onChangeMode3D={setMode3D}
        period={period}
        availablePeriods={availablePeriods}
        onChangePeriod={setPeriod}
        showLst={showLst}
        showNdvi={showNdvi}
        showHotspots={showHotspots}
        showPriority={showPriority}
        showUnitOutlines={showUnitOutlines}
        showHexFill={showHexFill}
        showLabels={showLabels}
        showBuildings={showBuildings}
        isDark={isDark}
        layerOpacity={layerOpacity}
        geeTileUrl={singleDateMetrics?.tile_url ?? geeTileMeta?.tile_url ?? null}
        tileBounds={singleDateMetrics?.tile_url ? null : (geeTileMeta?.bounds ?? null)}
        rasterLayerKey={
          singleDateMetrics?.tile_url
            ? `single:${singleDateMetrics.date}:${singleDateMetrics.layer}`
            : rasterLayerKey
        }
        tileSize={geeTileMeta?.tile_size ?? 256}
        cogStatus={cogStatus}
        sourceMode={geeTileMeta?.source_mode ?? null}
        rasterFetching={rasterFetching}
        loadingData={loadingPlaceData}
        onLocateUser={([lng, lat]) => applyFocusLocation(lat, lng, { source: 'gps' })}
        onRequestLocate={handleUseMyLocation}
        onLocateError={setLocateNotice}
        drawMode={drawMode}
        onDrawnGeometry={handleDrawnGeometry}
        onClickLiveWeather={handleClickLiveWeather}
        backendTileMetrics={backendTileMetrics}
        gibsLayer={gibsLayer}
        gibsDate={gibsDate}
        gibsOpacity={gibsOpacity}
        onGibsError={setGibsError}
        swipePct={swipePct}
        swipeRightLabel={
          singleDateMetrics?.date
            ? `${singleDateMetrics.date} (${singleDateMetrics.satellite})`
            : gibsLayer !== 'off'
              ? `NASA GIBS (${gibsDate})`
              : null
        }
      />

      {/* Desktop & Tablet Top Floating Header Pill */}
      <header className="glass-panel fixed left-3 right-3 top-3 z-30 hidden h-[60px] grid-cols-[auto_1fr_auto] items-center gap-3 rounded-[22px] px-4 md:grid lg:left-5 lg:right-5 lg:top-4 lg:grid-cols-[1fr_auto_1fr] lg:gap-4 lg:px-5">
        <Link
          to="/"
          className="explore-focus font-display flex justify-self-start items-center text-[23px] font-extrabold leading-none tracking-[-0.07em] text-[#17282F] lg:text-[24px] dark:text-[#E9F6ED]"
        >
          छा
          <span className="text-[#1E5A41] dark:text-[#C6EF77]">YA</span>
        </Link>

        <nav aria-label="Primary" className="no-scrollbar flex items-center justify-self-center gap-1 overflow-x-auto text-[12.5px] font-medium lg:gap-1.5 lg:text-[13px]">
          {buildAppNavItems(
            focus
              ? `lat=${focus.lat.toFixed(4)}&lng=${focus.lng.toFixed(4)}&r=${focus.radiusKm}&period=${encodeURIComponent(String(period).toLowerCase())}${focus.name ? `&name=${encodeURIComponent(focus.name)}` : ''}`
              : '',
          ).map((item) => {
            const active = item.id === 'explore'
            return (
              <Link
                key={item.id}
                to={item.to}
                aria-current={active ? 'page' : undefined}
                className={`inline-flex h-9 shrink-0 items-center whitespace-nowrap rounded-[11px] px-2.5 transition lg:px-3.5 ${active
                  ? 'neo-btn-accent font-semibold'
                  : 'text-[var(--ink-2)] hover:bg-[var(--surface-2)]/75 hover:text-[var(--ink)]'
                  }`}
              >
                {item.label}
              </Link>
            )
          })}
        </nav>

        <div className="flex items-center justify-self-end gap-2">
          <button
            type="button"
            onClick={() => setMobileFiltersOpen(true)}
            className="neo-btn inline-flex h-9 items-center gap-1.5 rounded-[11px] px-3 text-[12px] font-medium text-[var(--ink)] lg:hidden"
          >
            <SlidersHorizontal size={14} className="text-[var(--accent)]" />
            <span>Place &amp; Layers</span>
          </button>

          {focus && (
            <span className="hidden h-9 items-center gap-1.5 rounded-full border border-[var(--line)] bg-[var(--surface-2)] px-3.5 text-[11.5px] leading-none text-[var(--ink-2)] xl:inline-flex">
              <span className="h-1.5 w-1.5 rounded-full bg-[var(--accent)]" />
              Latest available imagery · {formatPeriodLabel(String(period))}
            </span>
          )}

          <button
            type="button"
            onClick={toggleTheme}
            aria-label={isDark ? 'Switch to light theme' : 'Switch to dark theme'}
            className="neo-btn inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-[11px] text-[var(--ink)] hover:text-[var(--accent)]"
          >
            {isDark ? <Sun size={15} /> : <Moon size={15} />}
          </button>
        </div>
      </header>

      {/* Phone Compact Floating Top Bar */}
      <header className="glass-panel fixed left-3 right-3 top-3 z-30 flex items-center justify-between gap-2 rounded-[18px] px-3 py-2 md:hidden">
        <div className="flex shrink-0 items-center gap-2">
          <NeoButton onClick={() => setMobileMenuOpen((v) => !v)} aria-label="Open menu" className="!min-h-[38px] !px-2.5 !py-1.5">
            <Menu size={16} />
          </NeoButton>
          <Link
            to="/"
            className="font-display flex items-center text-[20px] font-extrabold tracking-[-0.07em] text-[#17282F] dark:text-[#E9F6ED]"
          >
            छा<span className="text-[#1E5A41] dark:text-[#C6EF77]">YA</span>
          </Link>
        </div>

        <button
          type="button"
          onClick={() => setMobileFiltersOpen(true)}
          className="inset-field flex min-w-0 flex-1 items-center gap-1.5 rounded-[12px] px-2.5 py-1.5 text-left text-[12px] text-[var(--ink-2)]"
        >
          <Search size={13} className="shrink-0" />
          <span className="truncate">{focus?.name || (focus ? `${focus.lat.toFixed(3)}, ${focus.lng.toFixed(3)}` : 'Search any place...')}</span>
        </button>

        <NeoButton onClick={() => setMobileFiltersOpen(true)} aria-label="Layers and filters" className="!min-h-[38px] !px-2.5 !py-1.5">
          <SlidersHorizontal size={15} />
        </NeoButton>
      </header>

      <FloatingBottomDock
        querySuffix={
          focus
            ? `lat=${focus.lat.toFixed(4)}&lng=${focus.lng.toFixed(4)}&r=${focus.radiusKm}&period=${encodeURIComponent(String(period).toLowerCase())}${focus.name ? `&name=${encodeURIComponent(focus.name)}` : ''}`
            : ''
        }
      />

      {/* First-Visit Location Start Card (shown only when no ?lat=&lng= place is selected) */}
      {!focus && (
        <div className="pointer-events-none fixed inset-0 z-25 flex items-center justify-center px-4">
          <div className="explore-panel pointer-events-auto w-full max-w-[440px] rounded-[24px] p-6 shadow-2xl">
            <div className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.14em] text-[var(--accent)]">
              <MapPin size={13} />
              <span>Location-Centred Satellite Analysis</span>
            </div>
            <h1 className="font-display mt-1.5 text-[24px] font-semibold tracking-tight text-[var(--ink)]">
              Where do you want to look?
            </h1>
            <p className="mt-1.5 text-[13px] leading-relaxed text-[var(--ink-2)]">
              Analyze Sentinel-2 greenery, Landsat surface temperature, and priority plantation zones around any place.
            </p>

            <div className="mt-4 space-y-2.5">
              <div className="flex items-center justify-between text-[11px] text-[var(--ink-2)]">
                <span>Location status:</span>
                <span className="font-semibold capitalize text-[var(--ink)]">
                  {locationStatus.replace('_', ' ')}
                </span>
              </div>
              {renderSearchBox(false)}

              <NeoButton
                variant="primary"
                onClick={handleUseMyLocation}
                disabled={locating}
                className="w-full justify-center py-2.5 text-[13px]"
              >
                <LocateFixed size={15} />
                <span>{locating ? 'Locating you...' : 'Use my location'}</span>
              </NeoButton>

              {locateNotice && <p className="text-[11.5px] text-[var(--heat)]">{locateNotice}</p>}
            </div>

            <p className="mt-4 border-t border-[var(--line)] pt-3 text-center text-[11.5px] text-[var(--ink-2)]">
              Or click anywhere on the map to create a 3 km focus circle.
            </p>
          </div>
        </div>
      )}

      {/* Draw Toolbar (bottom-center / floating) */}
      <div className="pointer-events-none fixed bottom-24 left-1/2 z-20 hidden -translate-x-1/2 lg:bottom-6 lg:block">
        <div className="pointer-events-auto flex flex-col items-center gap-1.5">
          {analyzingDraw && (
            <span className="explore-panel rounded-full px-3 py-1 text-[11px] font-medium text-[var(--ink)]">
              Analyzing drawn area...
            </span>
          )}
          <DrawToolbar
            mode={drawMode}
            onChangeMode={setDrawMode}
            onClear={() => {
              setDrawMode('none')
              setAnalysisResult(null)
              setAnalysisError(null)
            }}
            onUploadGeoJSON={(geom) => {
              void handleDrawnGeometry(geom)
            }}
            hasShape={Boolean(analysisResult)}
            areaKm2={analysisResult ? Number((analysisResult.measured.area_ha / 100).toFixed(2)) : null}
            error={analysisError}
          />
        </div>
      </div>

      {/* Desktop Left Panel: Place + Layers */}
      <aside
        aria-label="Place and layers"
        className="explore-panel fixed bottom-5 left-4 top-[88px] z-20 hidden w-[clamp(292px,25vw,348px)] flex-col overflow-hidden rounded-[24px] lg:flex xl:left-5 xl:top-[92px]"
      >
        <div className="flex-1 space-y-4 overflow-y-auto p-4">
          {/* Place Block */}
          <section className="space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-[10.5px] font-semibold uppercase tracking-[0.14em] text-[var(--ink-2)]">Place</span>
              <button
                type="button"
                onClick={handleUseMyLocation}
                disabled={locating}
                className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--accent)] hover:underline"
              >
                <LocateFixed size={12} />
                <span>{locating ? 'Locating...' : 'Use my location'}</span>
              </button>
            </div>

            {renderSearchBox(true)}

            {locateNotice && <div className="text-[11px] text-[var(--heat)]">{locateNotice}</div>}

            <div>
              <div className="mb-1.5 flex items-center justify-between text-[11px] text-[var(--ink-2)]">
                <span>Analysis radius</span>
                <span className="tabular-nums font-medium text-[var(--ink)]">{focus?.radiusKm ?? DEFAULT_RADIUS_KM} km</span>
              </div>
              <SegmentedControl
                ariaLabel="Analysis radius in kilometers"
                value={String(focus?.radiusKm ?? DEFAULT_RADIUS_KM)}
                onChange={(val) => {
                  const r = parseRadiusParam(val)
                  if (focus) setFocus((curr) => (curr ? { ...curr, radiusKm: r } : curr))
                }}
                options={RADII_KM.map((r) => ({ value: String(r), label: `${r} km` }))}
              />
            </div>
          </section>

          <hr className="border-[var(--line)]" />

          {/* Base Layers */}
          <section className="space-y-1.5">
            <div className="flex items-center gap-1.5 text-[10.5px] font-semibold uppercase tracking-[0.14em] text-[var(--ink-2)]">
              <Layers size={11} />
              <span>Base layers</span>
            </div>
            <LayerSwitchRow
              label="NDVI vegetation (Sentinel-2)"
              checked={showNdvi}
              onChange={toggleNdviLayer}
            />
            <LayerSwitchRow
              label="Land surface temp (LANDSAT)"
              checked={showLst}
              onChange={toggleLstLayer}
            />
          </section>

          <hr className="border-[var(--line)]" />

          {/* Overlays */}
          <section className="space-y-1.5">
            <div className="text-[10.5px] font-semibold uppercase tracking-[0.14em] text-[var(--ink-2)]">Overlays</div>
            <LayerSwitchRow
              label="Heat hotspots"
              checked={showHotspots}
              onChange={setShowHotspots}
            />
            <LayerSwitchRow
              label="Priority planting zones"
              checked={showPriority}
              onChange={setShowPriority}
            />
            <LayerSwitchRow
              label={`Unit outlines (H3 res ${h3Res})`}
              checked={showUnitOutlines}
              onChange={setShowUnitOutlines}
            />
            <LayerSwitchRow
              label="Hexagon color fill (choropleth)"
              checked={showHexFill}
              onChange={setShowHexFill}
            />
            <LayerSwitchRow
              label="Place & road labels"
              checked={showLabels}
              onChange={setShowLabels}
            />
            <LayerSwitchRow
              label="Buildings & footprints (OSM)"
              checked={showBuildings}
              onChange={setShowBuildings}
            />
          </section>

          <InsetField className="space-y-1.5 p-3">
            <div className="flex items-center justify-between text-[11px]">
              <span className="text-[var(--ink-2)]">Raster opacity</span>
              <span className="tabular-nums font-semibold text-[var(--ink)]">{Math.round(layerOpacityInput * 100)}%</span>
            </div>
            <input
              type="range"
              min={10}
              max={100}
              value={Math.round(layerOpacityInput * 100)}
              onChange={(e) => setLayerOpacityInput(Number(e.target.value) / 100)}
              aria-label="Satellite raster opacity"
              className="w-full accent-[var(--accent)]"
            />
          </InsetField>

          {localSummary?.monsoon_notice && (
            <div className="rounded-[12px] border border-[var(--heat)]/30 bg-[var(--heat)]/10 px-3 py-2 text-[11px] leading-relaxed text-[var(--ink)]">
              {localSummary.monsoon_notice}
            </div>
          )}

          {loadingPlaceData && (
            <div className="text-[11px] text-[var(--ink-2)]">Refreshing H3 hexagons & regional summaries...</div>
          )}

          <NasaAndScenePanel
            apiBase={(import.meta.env.VITE_API_URL as string | undefined)?.replace(/\/$/, '') || ''}
            lat={focus?.lat ?? null}
            lng={focus?.lng ?? null}
            radiusKm={focus?.radiusKm ?? DEFAULT_RADIUS_KM}
            period={period}
            activeLayer={showNdvi ? 'ndvi' : 'lst'}
            gibsLayer={gibsLayer}
            gibsDate={gibsDate}
            gibsOpacity={gibsOpacity}
            gibsError={gibsError}
            onGibsChange={(layer, date, opacity) => {
              setGibsLayer(layer)
              setGibsDate(date)
              setGibsOpacity(opacity)
              setGibsError(null)
            }}
            onGibsError={setGibsError}
            onSceneTileChange={(metrics) => {
              setSingleDateMetrics(metrics)
            }}
            onSwipeChange={setSwipePct}
          />
        </div>

        {/* Sticky legend footer (compact scrollable height so layers stay visible above) */}
        <div className="max-h-[28vh] overflow-y-auto border-t border-[var(--line)] bg-[var(--surface)]/80 px-4 py-2.5">
          <HeatLegend
            mode={showNdvi ? 'ndvi' : 'lst'}
            imageDates={
              singleDateMetrics?.date
                ? { start: singleDateMetrics.date, end: singleDateMetrics.date }
                : (geeTileMeta?.image_dates ?? null)
            }
            dataSource={singleDateMetrics?.satellite ?? geeTileMeta?.data_source ?? localSummary?.meta?.data_source ?? null}
          />
          {gibsLayer !== 'off' && (
            <p className="mt-1.5 text-[10px] leading-snug text-[var(--ink-3)]">
              We acknowledge the use of imagery provided by services from NASA&apos;s Global Imagery Browse Services (GIBS), part of NASA&apos;s Earth Science Data and Information System (ESDIS).
            </p>
          )}
          {singleDateMetrics?.date ? (
            <div className="mt-1.5 space-y-0.5 text-[10px] text-[var(--ink-2)]">
              <div className="flex items-center justify-between font-medium text-[var(--ink)]">
                <span>
                  Single scene · {singleDateMetrics.satellite} ({singleDateMetrics.confidence})
                </span>
                <span className="tabular-nums">{singleDateMetrics.date}</span>
              </div>
              {singleDateMetrics.min != null && singleDateMetrics.max != null && (
                <div className="flex items-center justify-between tabular-nums">
                  <span>Scene range</span>
                  <span>
                    {singleDateMetrics.layer === 'ndvi'
                      ? `${singleDateMetrics.min.toFixed(2)} to ${singleDateMetrics.max.toFixed(2)}`
                      : `${singleDateMetrics.min.toFixed(1)}°C to ${singleDateMetrics.max.toFixed(1)}°C`}
                  </span>
                </div>
              )}
            </div>
          ) : (
            <>
              {((showNdvi && localSummary?.ndvi_min != null && localSummary?.ndvi_max != null) ||
                (showLst && localSummary?.lst_min != null && localSummary?.lst_max != null)) && (
                  <div className="mt-1 flex items-center justify-between text-[10px] tabular-nums text-[var(--ink-2)]">
                    <span>Local 2–98% stretch</span>
                    <span>
                      {showNdvi
                        ? `${localSummary?.ndvi_min?.toFixed(2)} to ${localSummary?.ndvi_max?.toFixed(2)}`
                        : `${localSummary?.lst_min?.toFixed(1)}°C to ${localSummary?.lst_max?.toFixed(1)}°C`}
                    </span>
                  </div>
                )}
              {geeTileMeta?.image_dates && (
                <div className="mt-1.5 space-y-0.5 text-[10px] text-[var(--ink-2)]">
                  {/* NDVI source line (Sentinel-2) */}
                  {(geeTileMeta.ndvi_image_date || geeTileMeta.image_date || geeTileMeta.image_dates) && (
                    <div className="flex items-center justify-between">
                      <span className="text-[var(--accent)]">NDVI · Sentinel-2</span>
                      <span className="tabular-nums">
                        {geeTileMeta.ndvi_image_date ?? geeTileMeta.image_date ?? `${geeTileMeta.image_dates.start} – ${geeTileMeta.image_dates.end}`}
                      </span>
                    </div>
                  )}
                  {/* LST source line (Landsat) — only if we have a separate LST date */}
                  {geeTileMeta.lst_image_date && (
                    <div className="flex items-center justify-between">
                      <span className="text-[var(--heat)]">LST · Landsat</span>
                      <span className="tabular-nums">{geeTileMeta.lst_image_date}</span>
                    </div>
                  )}
                  {/* Fallback: single source line when dates are identical */}
                  {!geeTileMeta.ndvi_image_date && !geeTileMeta.lst_image_date && (
                    <div className="flex items-center justify-between">
                      <span>{geeTileMeta.data_source || 'Earth Engine / COG'}</span>
                      <span className="tabular-nums">
                        {geeTileMeta.image_date || `${geeTileMeta.image_dates.start} – ${geeTileMeta.image_dates.end}`}
                      </span>
                    </div>
                  )}
                </div>
              )}
            </>
          )}
        </div>
      </aside>

      {/* Desktop Right Panel (xl+) */}
      <aside
        aria-label="Area analysis"
        className="explore-panel fixed bottom-5 right-5 top-[92px] z-20 hidden w-[clamp(308px,25vw,356px)] flex-col overflow-hidden rounded-[24px] xl:flex"
      >
        {renderRightPanelContent()}
      </aside>

      {/* Tablet toggle pill & drawer (lg..xl) */}
      <div className="fixed right-4 top-[88px] z-20 hidden lg:block xl:hidden">
        <NeoButton onClick={() => setTabletRightDrawerOpen((v) => !v)}>
          <Activity size={14} />
          <span>{tabletRightDrawerOpen ? 'Hide insights' : 'Area insights'}</span>
        </NeoButton>
      </div>

      {tabletRightDrawerOpen && (
        <aside className="explore-panel fixed bottom-5 right-4 top-[140px] z-30 flex w-[min(344px,calc(100vw-2rem))] flex-col overflow-hidden rounded-[24px] xl:hidden">
          {renderRightPanelContent()}
        </aside>
      )}

      {/* Mobile BottomSheet (< lg) */}
      <div className="lg:hidden">
        <BottomSheet expanded={mobileSheetExpanded} onToggle={() => setMobileSheetExpanded((v) => !v)}>
          {renderRightPanelContent()}
        </BottomSheet>
      </div>

      {/* Mobile Navigation Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-xs lg:hidden" onClick={() => setMobileMenuOpen(false)}>
          <div
            className="glass-sheet flex h-full w-[min(18.5rem,calc(100vw-2.5rem))] flex-col justify-between rounded-r-[24px] p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))]"
            onClick={(e) => e.stopPropagation()}
          >
            <div>
              <div className="flex items-center justify-between">
                <span className="font-display text-[22px] font-extrabold tracking-[-0.07em]">
                  छा<span className="text-[var(--accent)]">YA</span>
                </span>
                <button type="button" onClick={() => setMobileMenuOpen(false)} aria-label="Close menu" className="neo-btn inline-flex h-9 w-9 items-center justify-center rounded-[11px]">
                  <X size={16} />
                </button>
              </div>
              <nav className="mt-6 flex flex-col gap-1.5 text-[14px]">
                {buildAppNavItems().map((item) => {
                  const active = item.id === 'explore'
                  return (
                    <Link
                      key={item.id}
                      to={item.to}
                      onClick={() => setMobileMenuOpen(false)}
                      className={`rounded-[12px] px-3 py-2 ${active ? 'neo-btn-accent font-semibold' : 'hover:bg-[var(--surface-2)]'
                        }`}
                    >
                      {item.label}
                    </Link>
                  )
                })}
              </nav>
            </div>
            <div className="flex items-center justify-end gap-2 border-t border-[var(--line)] pt-4">
              <NeoButton onClick={toggleTheme} aria-label="Toggle theme" className="!px-2.5 !py-2">
                {isDark ? <Sun size={15} /> : <Moon size={15} />}
              </NeoButton>
            </div>
          </div>
        </div>
      )}

      {/* Mobile Filters & Place Search Drawer */}
      {mobileFiltersOpen && (
        <div className="fixed inset-0 z-50 bg-black/40 lg:hidden" onClick={() => setMobileFiltersOpen(false)}>
          <div
            className="glass-sheet ml-auto flex h-full w-[min(20rem,calc(100vw-1.5rem))] flex-col gap-4 overflow-y-auto rounded-l-[24px] p-4 pb-[max(1.25rem,env(safe-area-inset-bottom))]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 className="font-display text-[17px] font-semibold">Place & Layers</h3>
              <button type="button" onClick={() => setMobileFiltersOpen(false)} aria-label="Close filters" className="neo-btn inline-flex h-9 w-9 items-center justify-center rounded-[11px]">
                <X size={16} />
              </button>
            </div>

            {renderSearchBox(false)}

            <NeoButton variant="primary" onClick={handleUseMyLocation} disabled={locating} className="w-full justify-center">
              <LocateFixed size={14} />
              <span>{locating ? 'Locating...' : 'Use my location'}</span>
            </NeoButton>

            {locateNotice && <div className="text-[11px] text-[var(--heat)]">{locateNotice}</div>}

            <SegmentedControl
              ariaLabel="Analysis radius in kilometers"
              value={String(focus?.radiusKm ?? DEFAULT_RADIUS_KM)}
              onChange={(val) => {
                const r = parseRadiusParam(val)
                if (focus) setFocus((curr) => (curr ? { ...curr, radiusKm: r } : curr))
              }}
              options={RADII_KM.map((r) => ({ value: String(r), label: `${r} km` }))}
            />

            <div className="space-y-1.5 border-t border-[var(--line)] pt-3">
              <LayerSwitchRow label="NDVI vegetation" checked={showNdvi} onChange={toggleNdviLayer} />
              <LayerSwitchRow label="Land surface temp" checked={showLst} onChange={toggleLstLayer} />
              <LayerSwitchRow label="Heat hotspots" checked={showHotspots} onChange={setShowHotspots} />
              <LayerSwitchRow label="Priority zones" checked={showPriority} onChange={setShowPriority} />
              <LayerSwitchRow label="Unit outlines" checked={showUnitOutlines} onChange={setShowUnitOutlines} />
              <LayerSwitchRow label="Hexagon color fill" checked={showHexFill} onChange={setShowHexFill} />
              <LayerSwitchRow label="Place & road labels" checked={showLabels} onChange={setShowLabels} />
            </div>

            <div className="space-y-1.5 border-t border-[var(--line)] pt-3">
              <div className="flex items-center justify-between text-[11px]">
                <span className="text-[var(--ink-2)]">Raster opacity</span>
                <span className="tabular-nums font-semibold">{Math.round(layerOpacityInput * 100)}%</span>
              </div>
              <input
                type="range"
                min={10}
                max={100}
                value={Math.round(layerOpacityInput * 100)}
                onChange={(e) => setLayerOpacityInput(Number(e.target.value) / 100)}
                className="w-full accent-[var(--accent)]"
              />
            </div>

            <NasaAndScenePanel
              apiBase={(import.meta.env.VITE_API_URL as string | undefined)?.replace(/\/$/, '') || ''}
              lat={focus?.lat ?? null}
              lng={focus?.lng ?? null}
              radiusKm={focus?.radiusKm ?? DEFAULT_RADIUS_KM}
              period={period}
              activeLayer={showNdvi ? 'ndvi' : 'lst'}
              gibsLayer={gibsLayer}
              gibsDate={gibsDate}
              gibsOpacity={gibsOpacity}
              gibsError={gibsError}
              onGibsChange={(layer, date, opacity) => {
                setGibsLayer(layer)
                setGibsDate(date)
                setGibsOpacity(opacity)
                setGibsError(null)
              }}
              onGibsError={setGibsError}
              onSceneTileChange={(metrics) => {
                setSingleDateMetrics(metrics)
              }}
              onSwipeChange={setSwipePct}
            />
          </div>
        </div>
      )}
    </div>
  )
}
