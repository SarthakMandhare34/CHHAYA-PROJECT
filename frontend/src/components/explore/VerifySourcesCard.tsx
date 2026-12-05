import { useState } from 'react'
import { Check, ChevronDown, Copy, ExternalLink, ShieldCheck } from 'lucide-react'
import { InsetField } from './ui'

interface VerifySourcesCardProps {
  lat: number | null
  lng: number | null
  radiusKm: number
  period: string
  placeName?: string | null
  imageDates?: { start?: string; end?: string } | null
  sceneCount?: number | null
  satellites?: string[]
  singleDate?: string | null
  singleSceneIds?: string[]
  singleCollection?: string | null
  gibsDate?: string | null
}

/**
 * Collapsible source-verification panel showing exact GEE collections, formulas,
 * scene IDs, and pre-filled external verification links for the current pin.
 */
export function VerifySourcesCard({
  lat,
  lng,
  radiusKm,
  period,
  placeName,
  imageDates,
  sceneCount,
  satellites = [],
  singleDate,
  singleSceneIds = [],
  singleCollection,
  gibsDate,
}: VerifySourcesCardProps) {
  const [open, setOpen] = useState(false)
  const [copied, setCopied] = useState(false)

  if (lat === null || lng === null) return null

  const latStr = lat.toFixed(4)
  const lngStr = lng.toFixed(4)
  const dLat = radiusKm / 111.0
  const dLon = radiusKm / (111.0 * Math.max(0.2, Math.cos((lat * Math.PI) / 180)))
  const bboxStr = `${(lng - dLon).toFixed(4)},${(lat - dLat).toFixed(4)},${(lng + dLon).toFixed(4)},${(lat + dLat).toFixed(4)}`

  const checkDate = singleDate || imageDates?.end || '2026-04-15'
  const startIso = `${imageDates?.start || checkDate}T00:00:00.000Z`
  const endIso = `${imageDates?.end || checkDate}T23:59:59.999Z`

  const copernicusUrl = `https://browser.dataspace.copernicus.eu/?zoom=13&lat=${latStr}&lng=${lngStr}&themeId=DEFAULT-THEME&visualizationUrl=https%3A%2F%2Fsh.dataspace.copernicus.eu%2Fogc%2Fwms%2Fa91f72b5-f393-4320-bc0f-990129bd9e63&datasetId=S2_L2A_CDAS&fromTime=${encodeURIComponent(startIso)}&toTime=${encodeURIComponent(endIso)}&layerId=3_NDVI`
  const worldviewDate = gibsDate || checkDate
  const worldviewUrl = `https://worldview.earthdata.nasa.gov/?v=${encodeURIComponent(bboxStr)}&t=${encodeURIComponent(worldviewDate)}`
  const geeLandsatCatalogUrl = 'https://developers.google.com/earth-engine/datasets/catalog/LANDSAT_LC08_C02_T1_L2'
  const openMeteoWeatherUrl = `https://api.open-meteo.com/v1/forecast?latitude=${latStr}&longitude=${lngStr}&current=temperature_2m,relative_humidity_2m`
  const openMeteoAqiUrl = `https://air-quality-api.open-meteo.com/v1/air-quality?latitude=${latStr}&longitude=${lngStr}&current=us_aqi,pm2_5`
  const nominatimUrl = `https://nominatim.openstreetmap.org/reverse?lat=${latStr}&lon=${lngStr}&format=json`

  const handleCopyMeta = async () => {
    const payload = {
      location: { name: placeName || null, lat: Number(latStr), lng: Number(lngStr), radius_km: radiusKm },
      period,
      window: imageDates || null,
      satellites,
      scene_count: sceneCount ?? null,
      active_single_date: singleDate || null,
      active_scene_ids: singleSceneIds,
      datasets: {
        ndvi: 'COPERNICUS/S2_SR_HARMONIZED',
        lst_primary: ['LANDSAT/LC08/C02/T1_L2', 'LANDSAT/LC09/C02/T1_L2'],
        lst_trend_monsoon: ['MODIS/061/MOD11A1', 'MODIS/061/MOD11A2'],
        land_cover: 'ESA/WorldCover/v200',
        population: 'WorldPop/GP/100m/pop',
        buildings: 'GOOGLE/Research/open-buildings/v3/polygons',
        weather_aqi: 'Open-Meteo forecast & air-quality API',
      },
      verify_urls: {
        copernicus_ndvi: copernicusUrl,
        nasa_worldview: worldviewUrl,
        open_meteo_weather: openMeteoWeatherUrl,
        open_meteo_aqi: openMeteoAqiUrl,
      },
    }
    try {
      await navigator.clipboard.writeText(JSON.stringify(payload, null, 2))
      setCopied(true)
      setTimeout(() => setCopied(false), 1800)
    } catch {
      // Ignore clipboard denials
    }
  }

  return (
    <InsetField className="flex-col items-stretch overflow-hidden !px-0">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left transition hover:bg-[var(--accent)]/5"
      >
        <div className="flex items-center gap-2 min-w-0">
          <ShieldCheck size={14} className="shrink-0 text-[var(--accent)]" />
          <div className="min-w-0">
            <div className="text-[11.5px] font-semibold text-[var(--ink)]">Verify data & sources</div>
            <div className="truncate text-[10px] text-[var(--ink-2)]">
              Open live Sentinel-2, Landsat, NASA &amp; Open-Meteo feeds
            </div>
          </div>
        </div>
        <ChevronDown
          size={14}
          className={`shrink-0 text-[var(--ink-2)] transition-transform ${open ? 'rotate-180' : ''}`}
        />
      </button>

      {open && (
        <div className="space-y-2.5 border-t border-[var(--line)] px-3 py-2.5 text-[11px] leading-relaxed">
          <div className="flex flex-wrap items-center justify-between gap-1 text-[10px] text-[var(--ink-2)]">
            <span className="font-mono">
              Pin {latStr}, {lngStr} ({radiusKm} km)
            </span>
            {sceneCount != null && sceneCount > 0 && (
              <span className="rounded-full bg-[var(--accent)]/12 px-2 py-0.5 font-semibold text-[var(--accent)]">
                {sceneCount} clean scenes
              </span>
            )}
          </div>

          {singleSceneIds.length > 0 && (
            <div className="rounded-[8px] border border-[var(--line)] bg-[var(--surface)] px-2 py-1.5 text-[10px]">
              <div className="font-semibold text-[var(--ink)]">
                Active single-date scene ({singleCollection || 'GEE'})
              </div>
              <div className="mt-0.5 break-all font-mono text-[9.5px] text-[var(--ink-2)]">
                {singleSceneIds.join(', ')}
              </div>
            </div>
          )}

          {/* 1. NDVI */}
          <div className="rounded-[8px] border border-[var(--line)] bg-[var(--surface)] p-2">
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold text-[var(--ink)]">NDVI &amp; Tree Cover (10 m)</span>
              <a
                href={copernicusUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 font-semibold text-[var(--accent)] hover:underline"
              >
                Copernicus <ExternalLink size={10} />
              </a>
            </div>
            <div className="mt-0.5 font-mono text-[9.5px] text-[var(--ink-2)]">
              COPERNICUS/S2_SR_HARMONIZED · (B8−B4)/(B8+B4)
            </div>
          </div>

          {/* 2. LST */}
          <div className="rounded-[8px] border border-[var(--line)] bg-[var(--surface)] p-2">
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold text-[var(--ink)]">Surface Heat / LST (°C)</span>
              <div className="flex items-center gap-2">
                <a
                  href={geeLandsatCatalogUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-0.5 font-semibold text-[var(--accent)] hover:underline"
                >
                  Landsat <ExternalLink size={10} />
                </a>
                <a
                  href={worldviewUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-0.5 font-semibold text-[var(--accent)] hover:underline"
                >
                  NASA <ExternalLink size={10} />
                </a>
              </div>
            </div>
            <div className="mt-0.5 font-mono text-[9.5px] text-[var(--ink-2)]">
              LANDSAT/LC08_09/C02/T1_L2 · ST_B10*0.003418+149−273.15
            </div>
          </div>

          {/* 3. Live Weather & AQI */}
          <div className="rounded-[8px] border border-[var(--line)] bg-[var(--surface)] p-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold text-[var(--ink)]">Live Air Temp, Humidity &amp; AQI</span>
              <div className="flex items-center gap-2">
                <a
                  href={openMeteoWeatherUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-0.5 font-semibold text-[var(--accent)] hover:underline"
                >
                  Weather JSON <ExternalLink size={10} />
                </a>
                <a
                  href={openMeteoAqiUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-0.5 font-semibold text-[var(--accent)] hover:underline"
                >
                  AQI JSON <ExternalLink size={10} />
                </a>
              </div>
            </div>
            <div className="mt-0.5 text-[10px] text-[var(--ink-2)]">
              Direct Open-Meteo Forecast &amp; Air-Quality feeds for {latStr}, {lngStr}
            </div>
          </div>

          {/* 4. Land cover, population & geocoder */}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5 text-[10px] text-[var(--ink-2)]">
            <span>Mask: ESA WorldCover v200 · WorldPop 100 m</span>
            <a
              href={nominatimUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-0.5 font-medium text-[var(--accent)] hover:underline"
            >
              OSM Place JSON <ExternalLink size={10} />
            </a>
          </div>

          <button
            type="button"
            onClick={() => void handleCopyMeta()}
            className="flex w-full items-center justify-center gap-1.5 rounded-[8px] border border-[var(--line)] bg-[var(--surface)] px-2.5 py-1.5 text-[11px] font-medium text-[var(--ink)] transition hover:border-[var(--accent)]/50"
          >
            {copied ? <Check size={12} className="text-[var(--accent)]" /> : <Copy size={12} />}
            <span>{copied ? 'Copied verification metadata' : 'Copy coordinates & dataset metadata'}</span>
          </button>
        </div>
      )}
    </InsetField>
  )
}
