import { useEffect, useMemo, useRef, useState } from 'react'
import { Calendar, Info, Layers, Play, Pause } from 'lucide-react'
import { InsetField } from './explore/ui'

/**
 * NASA GIBS layer identifiers - verified from GetCapabilities
 * https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/1.0.0/WMTSCapabilities.xml
 */
export type GibsLayerId =
  | 'off'
  | 'VIIRS_SNPP_CorrectedReflectance_TrueColor' // VIIRS true color, 250m
  | 'MODIS_Terra_CorrectedReflectance_TrueColor' // MODIS Terra true color, 250m
  | 'MODIS_Terra_Land_Surface_Temp_Day' // MODIS Terra LST day, 1km

export interface SceneListItem {
  date: string
  satellite: string
  layer: 'ndvi' | 'lst'
  clean_pixel_share: number
  scene_id?: string | null
  collection?: string | null
}

export interface SingleDateMetrics {
  date: string
  satellite: string
  collection?: string
  scene_ids?: string[]
  layer?: 'ndvi' | 'lst'
  mean?: number | null
  min?: number | null
  max?: number | null
  p90?: number | null
  clean_pixel_share?: number
  tile_url?: string | null
  ndvi?: number
  lst_celsius?: number
  clean_pixels_pct?: number
  confidence: 'high' | 'medium' | 'estimated' | 'unavailable'
  error?: { code: string; message: string }
}

interface NasaAndScenePanelProps {
  apiBase: string
  lat: number | null
  lng: number | null
  radiusKm: number
  period: string
  activeLayer: 'ndvi' | 'lst'
  gibsLayer: GibsLayerId
  gibsDate: string
  gibsOpacity: number
  gibsError: string | null
  onGibsChange: (layer: GibsLayerId, date: string, opacity: number) => void
  onSceneTileChange: (metrics: SingleDateMetrics | null) => void
  onGibsError?: (error: string | null) => void
  onSwipeChange?: (pct: number | null) => void
}

/**
 * Constructs GIBS WMTS tile URL
 * @param layerId Verified GIBS layer identifier
 * @param date ISO date string (YYYY-MM-DD)
 * @param z zoom level
 * @param x tile x
 * @param y tile y
 * @returns WMTS tile URL
 */
export function getGibsTileUrl(
  layerId: GibsLayerId,
  date: string,
  z: number,
  x: number,
  y: number
): string {
  // MODIS LST uses Level7 PNG; TrueColor reflectance layers use Level9 JPEG
  const isLst = layerId === 'MODIS_Terra_Land_Surface_Temp_Day'
  const tileLevel = isLst ? 7 : 9
  const ext = isLst ? 'png' : 'jpeg'
  return `https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/${layerId}/default/${date}/GoogleMapsCompatible_Level${tileLevel}/${z}/${y}/${x}.${ext}`
}

/**
 * Gets the default date for a given GIBS layer (from GetCapabilities Default field)
 */
export function getDefaultGibsDate(layerId: GibsLayerId): string {
  const defaults: Record<string, string> = {
    VIIRS_SNPP_CorrectedReflectance_TrueColor: '2026-11-02',
    MODIS_Terra_CorrectedReflectance_TrueColor: '2026-12-02',
    MODIS_Terra_Land_Surface_Temp_Day: '2026-12-02',
  }
  return defaults[layerId] || '2024-01-15'
}

/**
 * NASA GIBS context layers and scene date picker
 */
export function NasaAndScenePanel({
  apiBase,
  lat,
  lng,
  radiusKm,
  period,
  activeLayer,
  gibsLayer,
  gibsDate,
  gibsOpacity,
  gibsError,
  onGibsChange,
  onSceneTileChange,
  onGibsError,
  onSwipeChange,
}: NasaAndScenePanelProps) {
  const [showNasaLayers, setShowNasaLayers] = useState(false)
  const [showClearScenes, setShowClearScenes] = useState(false)
  const [availableScenes, setAvailableScenes] = useState<SceneListItem[]>([])
  const [scenesLoading, setScenesLoading] = useState(false)
  const [selectedDate, setSelectedDate] = useState<string>('')
  const [sceneMetrics, setSceneMetrics] = useState<SingleDateMetrics | null>(null)
  const [playing, setPlaying] = useState(false)
  const [swipeEnabled, setSwipeEnabled] = useState(false)
  const [swipePct, setSwipePct] = useState(50)
  const playTimerRef = useRef<number | null>(null)
  const [tileCheckStatus, setTileCheckStatus] = useState<'checking' | 'ok' | 'missing' | null>(null)

  const isDebug = useMemo(
    () => typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('debug') === '1',
    [],
  )
  const [refNdvi, setRefNdvi] = useState('')
  const [refLst, setRefLst] = useState('')

  // Reset single scene selection when focus or period changes
  useEffect(() => {
    setSelectedDate('')
    setSceneMetrics(null)
    setPlaying(false)
    onSceneTileChange(null)
  }, [lat, lng, radiusKm, period])

  // Load clear scenes from backend when Clear Scenes panel is expanded
  useEffect(() => {
    if (!showClearScenes || lat == null || lng == null) {
      return
    }
    let cancelled = false
    setScenesLoading(true)
    Promise.resolve(
      fetch(
        `${apiBase}/api/v1/local/scenes?lat=${lat}&lng=${lng}&r=${radiusKm}&period=${encodeURIComponent(String(period).toLowerCase())}`,
      ),
    )
      .then((r) => (r && r.ok ? r.json() : null))
      .then((data) => {
        if (!cancelled && Array.isArray(data?.items)) {
          setAvailableScenes(data.items as SceneListItem[])
        }
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setScenesLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [showClearScenes, apiBase, lat, lng, radiusKm, period])

  const filteredScenes = useMemo(
    () => availableScenes.filter((s) => s.layer === activeLayer),
    [availableScenes, activeLayer],
  )

  const loadSingleDate = async (dateStr: string) => {
    setSelectedDate(dateStr)
    if (!dateStr || lat == null || lng == null) {
      setSceneMetrics(null)
      onSceneTileChange(null)
      return
    }
    try {
      const r = await fetch(
        `${apiBase}/api/v1/local/scene-metrics?lat=${lat}&lng=${lng}&r=${radiusKm}&date=${dateStr}&layer=${activeLayer}`,
      )
      if (r && r.ok) {
        const data = (await r.json()) as SingleDateMetrics
        setSceneMetrics(data)
        onSceneTileChange(data)
      }
    } catch {
      // keep existing state
    }
  }

  useEffect(() => {
    if (!playing || filteredScenes.length <= 1) {
      if (playTimerRef.current) window.clearInterval(playTimerRef.current)
      return
    }
    let idx = Math.max(0, filteredScenes.findIndex((s) => s.date === selectedDate))
    playTimerRef.current = window.setInterval(() => {
      idx = (idx + 1) % filteredScenes.length
      void loadSingleDate(filteredScenes[idx].date)
    }, 1800)
    return () => {
      if (playTimerRef.current) window.clearInterval(playTimerRef.current)
    }
  }, [playing, filteredScenes, selectedDate])

  // Date ranges per layer (from GIBS GetCapabilities 2026-12-04)
  // https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/1.0.0/WMTSCapabilities.xml
  const layerDateRanges: Record<string, { start: string; end: string; default: string }> = {
    VIIRS_SNPP_CorrectedReflectance_TrueColor: { start: '2015-11-24', end: '2026-11-02', default: '2026-11-02' },
    MODIS_Terra_CorrectedReflectance_TrueColor: { start: '2000-02-24', end: '2026-12-02', default: '2026-12-02' },
    MODIS_Terra_Land_Surface_Temp_Day: { start: '2000-02-24', end: '2026-12-02', default: '2026-12-02' },
  }

  const layerInfo = gibsLayer !== 'off' ? layerDateRanges[gibsLayer] : null
  const maxDate = layerInfo?.end || new Date().toISOString().slice(0, 10)
  const minDate = layerInfo?.start || '2000-01-01'

  // Verify tile availability when layer/date changes
  // Uses GET (not HEAD) — GIBS doesn't guarantee HEAD support. z=1/y=0/x=1 is a tile in
  // the northern hemisphere that is non-empty for any real imagery date.
  useEffect(() => {
    if (gibsLayer === 'off' || !gibsDate) {
      setTileCheckStatus(null)
      onGibsError?.(null)
      return
    }

    // Choose correct tile matrix level & image format per layer
    const isLst = gibsLayer === 'MODIS_Terra_Land_Surface_Temp_Day'
    const tileLevel = isLst ? 7 : 9
    const ext = isLst ? 'png' : 'jpeg'
    // z=1, x=1, y=0 — northern hemisphere check tile
    const testUrl = `https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/${gibsLayer}/default/${gibsDate}/GoogleMapsCompatible_Level${tileLevel}/1/1/0.${ext}`

    setTileCheckStatus('checking')

    fetch(testUrl, { method: 'GET', signal: AbortSignal.timeout(8000) })
      .then((res) => {
        if (res.ok) {
          setTileCheckStatus('ok')
          onGibsError?.(null)
        } else {
          setTileCheckStatus('missing')
          onGibsError?.(`No NASA imagery for ${gibsDate}; try an earlier date`)
        }
      })
      .catch(() => {
        // Network error or CORS — don't block the layer, just clear chip
        setTileCheckStatus(null)
        onGibsError?.(null)
      })
  }, [gibsLayer, gibsDate, onGibsError])

  return (
    <div className="space-y-3">
      {/* NASA Context Layers */}
      <div className="explore-panel p-3">
        <button
          type="button"
          onClick={() => setShowNasaLayers((v) => !v)}
          className="flex w-full items-center justify-between text-left"
        >
          <div className="flex items-center gap-2">
            <Layers size={16} className="text-[var(--accent)]" />
            <span className="text-[14px] font-semibold text-[var(--ink)]">NASA Daily View</span>
          </div>
          <span className="text-[12px] text-[var(--ink-2)]">{showNasaLayers ? '−' : '+'}</span>
        </button>

        {showNasaLayers && (
          <div className="mt-3 space-y-3">
            <div className="rounded-[10px] border border-[var(--line)] bg-[var(--surface-2)] p-2 text-[11px] text-[var(--ink-2)]">
              <Info size={12} className="mb-1 inline" /> Regional context, 250m to 1km.
              <br />
              <strong>Not for neighbourhood hotspots.</strong>
            </div>

            <div className="space-y-2">
              <label className="text-[11px] font-semibold text-[var(--ink-2)]">Select Layer</label>
              <select
                value={gibsLayer}
                onChange={(e) => {
                  const newLayer = e.target.value as GibsLayerId
                  // Reset date to the layer's known-good default when switching layers
                  const newDate = newLayer !== 'off' ? (layerDateRanges[newLayer]?.default || gibsDate) : gibsDate
                  onGibsChange(newLayer, newDate, gibsOpacity)
                }}
                className="w-full rounded-[10px] border border-[var(--line)] bg-[var(--surface)] px-3 py-2 text-[13px] text-[var(--ink)] outline-none"
              >
                <option value="off">Off</option>
                <option value="VIIRS_SNPP_CorrectedReflectance_TrueColor">VIIRS True Color (250m)</option>
                <option value="MODIS_Terra_CorrectedReflectance_TrueColor">MODIS True Color (250m)</option>
                <option value="MODIS_Terra_Land_Surface_Temp_Day">MODIS LST Day (1km)</option>
              </select>
            </div>

            {gibsLayer !== 'off' && (
              <>
                <InsetField>
                  <Calendar size={14} className="mr-2 shrink-0 text-[var(--accent)]" />
                  <input
                    type="date"
                    value={gibsDate}
                    min={minDate}
                    max={maxDate}
                    onChange={(e) => onGibsChange(gibsLayer, e.target.value, gibsOpacity)}
                    className="w-full bg-transparent text-[13px] text-[var(--ink)] outline-none"
                  />
                </InsetField>

                <div>
                  <label className="flex items-center justify-between text-[11px] text-[var(--ink-2)]">
                    <span>Opacity</span>
                    <span>{Math.round(gibsOpacity * 100)}%</span>
                  </label>
                  <input
                    type="range"
                    min={0.2}
                    max={1}
                    step={0.1}
                    value={gibsOpacity}
                    onChange={(e) => onGibsChange(gibsLayer, gibsDate, Number(e.target.value))}
                    className="w-full accent-[var(--accent)]"
                  />
                </div>

                {tileCheckStatus === 'checking' && (
                  <div className="rounded-[8px] border border-blue-500/30 bg-blue-50 p-2 text-[11px] text-blue-800 dark:bg-blue-950 dark:text-blue-200">
                    Checking NASA tiles...
                  </div>
                )}

                {tileCheckStatus === 'missing' && gibsError && (
                  <div className="rounded-[8px] border border-orange-500/30 bg-orange-50 p-2 text-[11px] text-orange-800 dark:bg-orange-950 dark:text-orange-200">
                    {gibsError}
                  </div>
                )}
              </>
            )}

            {gibsLayer !== 'off' && (
              <div className="text-[10px] text-[var(--ink-2)]">
                Available: <strong>{minDate}</strong> to <strong>{maxDate}</strong>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Scene Date Picker, Animation & Swipe Compare */}
      <div className="explore-panel p-3 space-y-2">
        <button
          type="button"
          onClick={() => setShowClearScenes((v) => !v)}
          className="flex w-full items-center justify-between text-left"
        >
          <div className="flex items-center gap-1.5">
            <Calendar size={15} className="text-[var(--accent)]" />
            <span className="text-[13px] font-semibold text-[var(--ink)]">
              Clear Scenes ({activeLayer.toUpperCase()})
            </span>
          </div>
          <span className="text-[12px] text-[var(--ink-2)]">{showClearScenes ? '−' : '+'}</span>
        </button>

        {showClearScenes && (
          <div className="space-y-2 pt-1">
            {filteredScenes.length > 0 && (
              <button
                type="button"
                onClick={() => void loadSingleDate(filteredScenes[0].date)}
                className="w-full rounded-[8px] bg-[var(--accent)]/15 px-2 py-1 text-[11px] font-semibold text-[var(--accent)] hover:bg-[var(--accent)]/25"
              >
                Latest clear scene ({filteredScenes[0].date})
              </button>
            )}

            <div className="flex items-center gap-1.5">
              <select
                aria-label="Select clear scene date"
                value={selectedDate}
                onChange={(e) => void loadSingleDate(e.target.value)}
                disabled={scenesLoading}
                className="flex-1 rounded-[10px] border border-[var(--line)] bg-[var(--surface)] px-2.5 py-1.5 text-[12px] text-[var(--ink)] outline-none"
              >
                <option value="">
                  {scenesLoading ? 'Loading clear scenes...' : `Seasonal composite (${period})`}
                </option>
                {filteredScenes.map((s) => (
                  <option key={`${s.date}-${s.satellite}`} value={s.date}>
                    {s.date} · {s.satellite} ({Math.round(s.clean_pixel_share * 100)}% clear)
                  </option>
                ))}
              </select>

              {filteredScenes.length > 1 && (
                <button
                  type="button"
                  onClick={() => setPlaying((p) => !p)}
                  aria-label={playing ? 'Pause date animation' : 'Play clear dates'}
                  className="inline-flex items-center gap-1 rounded-[10px] border border-[var(--line)] bg-[var(--surface)] px-2.5 py-1.5 text-[11px] font-medium text-[var(--ink)]"
                >
                  {playing ? <Pause size={12} /> : <Play size={12} />}
                  <span>{playing ? 'Pause' : 'Play'}</span>
                </button>
              )}
            </div>

            {sceneMetrics && (
              <div className="rounded-[10px] border border-[var(--line)] bg-[var(--surface-2)] p-2 text-[11px]">
                <div className="flex items-center justify-between font-semibold text-[var(--ink)]">
                  <span>
                    {sceneMetrics.date} · {sceneMetrics.satellite}
                  </span>
                  <span className="capitalize text-[var(--ink-2)]">{sceneMetrics.confidence}</span>
                </div>
                {sceneMetrics.error ? (
                  <p className="mt-1 text-[var(--heat)]">{sceneMetrics.error.message}</p>
                ) : (
                  <>
                    <div className="mt-1 grid grid-cols-3 gap-1 tabular-nums text-[var(--ink-2)]">
                      <span>Mean: {sceneMetrics.mean ?? '--'}</span>
                      <span>P90: {sceneMetrics.p90 ?? '--'}</span>
                      <span>
                        Clear:{' '}
                        {sceneMetrics.clean_pixel_share != null
                          ? `${Math.round(sceneMetrics.clean_pixel_share * 100)}%`
                          : '--'}
                      </span>
                    </div>
                    {sceneMetrics.scene_ids && sceneMetrics.scene_ids.length > 0 && (
                      <div className="mt-1 truncate font-mono text-[9.5px] text-[var(--ink-2)]" title={sceneMetrics.scene_ids.join(', ')}>
                        ID: {sceneMetrics.scene_ids[0]}
                      </div>
                    )}
                  </>
                )}
              </div>
            )}

            <div className="flex items-center justify-between gap-2 pt-0.5 text-[11px] text-[var(--ink-2)]">
              <label className="flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={swipeEnabled}
                  onChange={(e) => {
                    const on = e.target.checked
                    setSwipeEnabled(on)
                    onSwipeChange?.(on ? swipePct : null)
                  }}
                  className="accent-[var(--accent)]"
                />
                <span>Date / layer swipe</span>
              </label>
              {swipeEnabled && (
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={swipePct}
                  aria-label="Date swipe split percentage"
                  onChange={(e) => {
                    const v = Number(e.target.value)
                    setSwipePct(v)
                    onSwipeChange?.(v)
                  }}
                  className="w-24 accent-[var(--accent)]"
                />
              )}
            </div>
          </div>
        )}
      </div>

      {/* Developer-only Validation Helper (?debug=1) */}
      {isDebug && (
        <div className="space-y-1.5 rounded-[12px] border border-dashed border-amber-500/60 bg-amber-500/10 p-2.5 text-[11px]">
          <div className="font-semibold text-amber-800 dark:text-amber-200">
            Developer Validation Helper (?debug=1)
          </div>
          <div className="text-[var(--ink-2)]">
            {lat?.toFixed(4)}, {lng?.toFixed(4)} · {selectedDate || period}
          </div>
          <div className="grid grid-cols-2 gap-1.5">
            <input
              type="number"
              step="0.01"
              placeholder="Ref viewer NDVI"
              value={refNdvi}
              onChange={(e) => setRefNdvi(e.target.value)}
              className="rounded border border-[var(--line)] bg-[var(--surface)] px-2 py-1 text-[11px]"
            />
            <input
              type="number"
              step="0.1"
              placeholder="Ref viewer LST (°C)"
              value={refLst}
              onChange={(e) => setRefLst(e.target.value)}
              className="rounded border border-[var(--line)] bg-[var(--surface)] px-2 py-1 text-[11px]"
            />
          </div>
          {sceneMetrics?.mean != null && (
            <div className="tabular-nums text-[var(--ink)]">
              CHHAYA {activeLayer.toUpperCase()}: {sceneMetrics.mean}
              {activeLayer === 'ndvi' && refNdvi !== '' && (
                <span> (Δ {(sceneMetrics.mean - Number(refNdvi)).toFixed(3)})</span>
              )}
              {activeLayer === 'lst' && refLst !== '' && (
                <span> (Δ {(sceneMetrics.mean - Number(refLst)).toFixed(1)} °C)</span>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
