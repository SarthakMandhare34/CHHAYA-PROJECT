import { useEffect, useRef, useState } from 'react'
import * as maplibregl from 'maplibre-gl'
import 'maplibre-gl/dist/maplibre-gl.css'
import type { PriorityZoneGeoJSON } from '../../services/chhayaApi'

interface PriorityZonesMapProps {
  center: [number, number] // [lat, lng]
  radiusKm: number
  geojson: PriorityZoneGeoJSON | null
  selectedId: string | null
  onSelectZone: (id: string) => void
}

function scoreFillExpression(): maplibregl.ExpressionSpecification {
  return [
    'interpolate',
    ['linear'],
    ['coalesce', ['get', 'priority_score'], 0],
    0,
    '#fef3c7',
    35,
    '#fcd34d',
    55,
    '#fb923c',
    75,
    '#ea580c',
    90,
    '#b91c1c',
  ]
}

export default function PriorityZonesMap({
  center,
  radiusKm,
  geojson,
  selectedId,
  onSelectZone,
}: PriorityZonesMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const mapRef = useRef<maplibregl.Map | null>(null)
  const markersRef = useRef<maplibregl.Marker[]>([])
  const onSelectRef = useRef(onSelectZone)
  onSelectRef.current = onSelectZone

  const [ready, setReady] = useState(false)
  const [basemap, setBasemap] = useState<'street' | 'satellite'>('street')

  useEffect(() => {
    if (!containerRef.current) return

    const map = new maplibregl.Map({
      container: containerRef.current,
      center: [center[1], center[0]],
      zoom: radiusKm >= 8 ? 11.4 : radiusKm >= 5 ? 12.1 : 12.9,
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
            attribution: '© OpenFreeMap',
          },
        },
        layers: [
          {
            id: 'osm-base',
            type: 'raster',
            source: 'osm',
            paint: { 'raster-saturation': -0.45, 'raster-contrast': -0.05 },
          },
          {
            id: 'sat-base',
            type: 'raster',
            source: 'satellite',
            layout: { visibility: 'none' },
          },
        ],
      },
    })

    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right')

    map.on('load', () => {
      map.addSource('pz-zones', {
        type: 'geojson',
        data: { type: 'FeatureCollection', features: [] },
      })

      map.addLayer({
        id: 'pz-fill',
        type: 'fill',
        source: 'pz-zones',
        paint: {
          'fill-color': scoreFillExpression(),
          'fill-opacity': 0.58,
        },
      })

      map.addLayer({
        id: 'pz-outline',
        type: 'line',
        source: 'pz-zones',
        paint: {
          'line-color': '#1e293b',
          'line-width': 1,
          'line-opacity': 0.45,
        },
      })

      map.addLayer({
        id: 'pz-selected',
        type: 'line',
        source: 'pz-zones',
        filter: ['==', ['get', 'id'], ''],
        paint: {
          'line-color': '#1F6F54',
          'line-width': 3.5,
          'line-opacity': 1,
        },
      })

      // Crisp road + place labels above priority hexagons (Google Maps Hybrid style)
      const labelExpr: maplibregl.ExpressionSpecification = [
        'coalesce',
        ['get', 'name:latin'],
        ['get', 'name_en'],
        ['get', 'name'],
      ]

      map.addLayer({
        id: 'pz-road-hints',
        type: 'line',
        source: 'ofm',
        'source-layer': 'transportation',
        minzoom: 11,
        filter: ['in', ['get', 'class'], ['literal', ['motorway', 'trunk', 'primary', 'secondary', 'tertiary']]],
        paint: {
          'line-color': 'rgba(255,255,255,0.65)',
          'line-width': 1.2,
          'line-opacity': 0.35,
        },
      })

      map.addLayer({
        id: 'pz-road-labels',
        type: 'symbol',
        source: 'ofm',
        'source-layer': 'transportation_name',
        minzoom: 12,
        layout: {
          'symbol-placement': 'line',
          'text-field': labelExpr,
          'text-font': ['Noto Sans Regular'],
          'text-size': 11,
          'symbol-spacing': 260,
        },
        paint: {
          'text-color': '#1e293b',
          'text-halo-color': 'rgba(255,255,255,0.92)',
          'text-halo-width': 1.8,
        },
      })

      map.addLayer({
        id: 'pz-place-labels',
        type: 'symbol',
        source: 'ofm',
        'source-layer': 'place',
        filter: [
          'in',
          ['get', 'class'],
          ['literal', ['city', 'town', 'suburb', 'neighbourhood', 'quarter', 'village', 'locality']],
        ],
        layout: {
          'text-field': labelExpr,
          'text-font': ['Noto Sans Bold'],
          'text-size': ['interpolate', ['linear'], ['zoom'], 10, 11.5, 14, 14],
          'text-max-width': 8,
        },
        paint: {
          'text-color': '#0f172a',
          'text-halo-color': 'rgba(255,255,255,0.94)',
          'text-halo-width': 2.1,
        },
      })

      map.on('click', 'pz-fill', (e: maplibregl.MapLayerMouseEvent) => {
        const id = e.features?.[0]?.properties?.id
        if (id) onSelectRef.current(String(id))
      })
      map.on('mouseenter', 'pz-fill', () => {
        map.getCanvas().style.cursor = 'pointer'
      })
      map.on('mouseleave', 'pz-fill', () => {
        map.getCanvas().style.cursor = ''
      })

      setReady(true)
    })

    mapRef.current = map
    return () => {
      markersRef.current.forEach((m) => m.remove())
      markersRef.current = []
      map.remove()
      mapRef.current = null
      setReady(false)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Recenter when target city / radius changes
  useEffect(() => {
    const map = mapRef.current
    if (!map || !ready) return
    map.easeTo({
      center: [center[1], center[0]],
      zoom: radiusKm >= 8 ? 11.4 : radiusKm >= 5 ? 12.1 : 12.9,
      duration: 500,
    })
  }, [ready, center, radiusKm])

  // Switch basemap & contrast halo
  useEffect(() => {
    const map = mapRef.current
    if (!map || !ready) return
    const isSat = basemap === 'satellite'
    if (map.getLayer('sat-base') && map.getLayer('osm-base')) {
      map.setLayoutProperty('sat-base', 'visibility', isSat ? 'visible' : 'none')
      map.setLayoutProperty('osm-base', 'visibility', isSat ? 'none' : 'visible')
    }
    if (map.getLayer('pz-place-labels')) {
      map.setPaintProperty('pz-place-labels', 'text-color', isSat ? '#f8fafc' : '#0f172a')
      map.setPaintProperty('pz-place-labels', 'text-halo-color', isSat ? 'rgba(15,23,42,0.92)' : 'rgba(255,255,255,0.94)')
    }
    if (map.getLayer('pz-road-labels')) {
      map.setPaintProperty('pz-road-labels', 'text-color', isSat ? '#e2e8f0' : '#1e293b')
      map.setPaintProperty('pz-road-labels', 'text-halo-color', isSat ? 'rgba(15,23,42,0.92)' : 'rgba(255,255,255,0.92)')
    }
  }, [ready, basemap])

  // Update GeoJSON zones & top-5 rank badges
  useEffect(() => {
    const map = mapRef.current
    if (!map || !ready) return
    const src = map.getSource('pz-zones') as maplibregl.GeoJSONSource | undefined
    if (src) {
      src.setData(
        (geojson as unknown as maplibregl.GeoJSONSourceSpecification['data']) ?? {
          type: 'FeatureCollection',
          features: [],
        },
      )
    }

    markersRef.current.forEach((m) => m.remove())
    markersRef.current = []

    const topFeatures = (geojson?.features ?? []).slice(0, 5)
    for (const feat of topFeatures) {
      const ring = feat.geometry?.coordinates?.[0]
      if (!ring || ring.length === 0) continue
      const lng = ring.reduce((acc, p) => acc + p[0], 0) / ring.length
      const lat = ring.reduce((acc, p) => acc + p[1], 0) / ring.length
      const id = String(feat.properties.id)
      const rank = feat.properties.rank ?? ''
      const active = id === selectedId

      const el = document.createElement('button')
      el.type = 'button'
      el.textContent = `${rank}`
      el.title = `#${rank} ${feat.properties.name || id}`
      el.className = `flex h-6 w-6 items-center justify-center rounded-full border text-[11px] font-bold shadow transition-transform hover:scale-110 ${
        active
          ? 'border-white bg-[#1F6F54] text-white scale-110'
          : 'border-[#1e293b]/40 bg-white text-[#0f172a]'
      }`
      el.addEventListener('click', (ev) => {
        ev.stopPropagation()
        onSelectRef.current(id)
      })

      const marker = new maplibregl.Marker({ element: el }).setLngLat([lng, lat]).addTo(map)
      markersRef.current.push(marker)
    }
  }, [ready, geojson, selectedId])

  // Highlight selected hexagon + pan gently if off-center
  useEffect(() => {
    const map = mapRef.current
    if (!map || !ready) return
    if (map.getLayer('pz-selected')) {
      map.setFilter('pz-selected', ['==', ['get', 'id'], selectedId ?? ''])
    }
    if (selectedId && geojson?.features) {
      const feat = geojson.features.find((f) => String(f.properties.id) === selectedId)
      const ring = feat?.geometry?.coordinates?.[0]
      if (ring && ring.length > 0) {
        const lng = ring.reduce((acc, p) => acc + p[0], 0) / ring.length
        const lat = ring.reduce((acc, p) => acc + p[1], 0) / ring.length
        map.easeTo({ center: [lng, lat], duration: 350 })
      }
    }
  }, [ready, selectedId, geojson])

  return (
    <div className="relative h-[380px] w-full overflow-hidden rounded-[18px] border border-[var(--line)] bg-[#bcd6db] lg:h-[430px]">
      <div ref={containerRef} className="h-full w-full" />

      {/* Basemap switcher */}
      <div className="absolute left-3 top-3 z-10 inline-flex rounded-[10px] border border-[var(--line)] bg-[var(--surface)]/95 p-0.5 text-[11px] font-medium shadow-sm backdrop-blur">
        <button
          type="button"
          onClick={() => setBasemap('street')}
          className={`rounded-[8px] px-2.5 py-1 transition-colors ${
            basemap === 'street' ? 'bg-[var(--accent)] text-[var(--on-accent)]' : 'text-[var(--ink-2)] hover:text-[var(--ink)]'
          }`}
        >
          Map
        </button>
        <button
          type="button"
          onClick={() => setBasemap('satellite')}
          className={`rounded-[8px] px-2.5 py-1 transition-colors ${
            basemap === 'satellite' ? 'bg-[var(--accent)] text-[var(--on-accent)]' : 'text-[var(--ink-2)] hover:text-[var(--ink)]'
          }`}
        >
          Satellite
        </button>
      </div>

      {/* Color legend pill */}
      <div className="absolute bottom-3 left-3 z-10 flex items-center gap-2 rounded-[10px] border border-[var(--line)] bg-[var(--surface)]/95 px-2.5 py-1.5 text-[10.5px] shadow-sm backdrop-blur">
        <span className="font-semibold text-[var(--ink)]">Priority</span>
        <div
          className="h-2.5 w-24 rounded-full"
          style={{ background: 'linear-gradient(90deg, #fef3c7 0%, #fcd34d 35%, #fb923c 60%, #ea580c 80%, #b91c1c 100%)' }}
        />
        <span className="tabular-nums text-[var(--ink-2)]">0 → 100</span>
      </div>
    </div>
  )
}
