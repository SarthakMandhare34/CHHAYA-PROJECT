import { useRef } from 'react'
import { Circle, Pentagon, Square, Trash2, Upload, X } from 'lucide-react'
import type { GeoJsonPolygon } from '../../data/exploreData'

export type DrawMode = 'none' | 'polygon' | 'rectangle' | 'circle'

interface DrawToolbarProps {
  mode: DrawMode
  onChangeMode: (mode: DrawMode) => void
  onClear: () => void
  onUploadGeoJSON: (geometry: GeoJsonPolygon) => void
  hasShape: boolean
  areaKm2: number | null
  error: string | null
}

export function DrawToolbar({
  mode,
  onChangeMode,
  onClear,
  onUploadGeoJSON,
  hasShape,
  areaKm2,
  error,
}: DrawToolbarProps) {
  const fileRef = useRef<HTMLInputElement | null>(null)

  const handleFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    if (file.size > 2 * 1024 * 1024) {
      alert('Boundary file must be under 2 MB.')
      return
    }
    try {
      const text = await file.text()
      const json = JSON.parse(text) as {
        type?: string
        features?: Array<{ geometry?: GeoJsonPolygon }>
        geometry?: GeoJsonPolygon
        coordinates?: number[][][]
      }
      if (json.type === 'FeatureCollection' && json.features?.[0]?.geometry?.type === 'Polygon') {
        onUploadGeoJSON(json.features[0].geometry)
      } else if (json.type === 'Feature' && json.geometry?.type === 'Polygon') {
        onUploadGeoJSON(json.geometry)
      } else if (json.type === 'Polygon' && Array.isArray(json.coordinates)) {
        onUploadGeoJSON({ type: 'Polygon', coordinates: json.coordinates })
      } else {
        alert('Please upload a GeoJSON Polygon or FeatureCollection.')
      }
    } catch {
      alert('Invalid GeoJSON file.')
    } finally {
      if (fileRef.current) fileRef.current.value = ''
    }
  }

  return (
    <div className="pointer-events-none flex max-w-[calc(100vw-2rem)] flex-col items-center gap-1.5">
      <div className="glass-panel pointer-events-auto flex flex-wrap items-center justify-center gap-1 rounded-[18px] p-1.5">
        <span className="font-ibm px-2 text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--ink-2)]">
          Draw area
        </span>
        {[
          { id: 'polygon' as const, icon: Pentagon, label: 'Polygon' },
          { id: 'rectangle' as const, icon: Square, label: 'Rectangle' },
          { id: 'circle' as const, icon: Circle, label: 'Circle' },
        ].map((tool) => {
          const Icon = tool.icon
          const active = mode === tool.id
          return (
            <button
              key={tool.id}
              type="button"
              onClick={() => onChangeMode(active ? 'none' : tool.id)}
              aria-label={`Draw ${tool.label}`}
              aria-pressed={active}
              title={tool.label}
              className={`explore-focus flex h-9 w-9 items-center justify-center rounded-[12px] transition-all ${
                active
                  ? 'neo-btn-accent'
                  : 'text-[var(--ink-2)] hover:bg-[var(--surface-2)]/80 hover:text-[var(--ink)]'
              }`}
            >
              <Icon size={15} />
            </button>
          )
        })}

        <button
          type="button"
          onClick={() => fileRef.current?.click()}
          aria-label="Upload GeoJSON boundary"
          title="Upload GeoJSON (max 2 MB)"
          className="explore-focus flex h-9 w-9 items-center justify-center rounded-[12px] text-[var(--ink-2)] hover:bg-[var(--surface-2)]/80 hover:text-[var(--ink)]"
        >
          <Upload size={15} />
        </button>
        <input ref={fileRef} type="file" accept=".geojson,.json" className="hidden" onChange={handleFile} />

        {hasShape && (
          <button
            type="button"
            onClick={onClear}
            aria-label="Delete drawn shape"
            title="Delete shape"
            className="explore-focus flex h-9 w-9 items-center justify-center rounded-[12px] text-[var(--heat)] hover:bg-[var(--surface-2)]/80"
          >
            <Trash2 size={15} />
          </button>
        )}

        {mode !== 'none' && (
          <button
            type="button"
            onClick={() => onChangeMode('none')}
            aria-label="Cancel drawing"
            title="Cancel (Esc)"
            className="explore-focus flex h-9 w-9 items-center justify-center rounded-[12px] text-[var(--ink-2)] hover:bg-[var(--surface-2)]/80"
          >
            <X size={15} />
          </button>
        )}
      </div>

      {mode !== 'none' && (
        <div className="glass-panel pointer-events-auto rounded-[12px] px-3 py-1.5 text-center text-[11px] text-[var(--ink-2)]">
          {mode === 'polygon' && 'Click to add points, double-click to finish (Esc to cancel)'}
          {mode === 'rectangle' && 'Click two opposite corners to draw rectangle (Esc to cancel)'}
          {mode === 'circle' && 'Click centre, then click edge to set radius (Esc to cancel)'}
        </div>
      )}

      {areaKm2 !== null && (
        <div className="glass-panel pointer-events-auto rounded-[12px] px-3 py-1 text-[11px] font-medium text-[var(--ink)]">
          Selected area: {areaKm2 < 1 ? `${(areaKm2 * 100).toFixed(1)} ha` : `${areaKm2.toFixed(2)} km²`}
        </div>
      )}

      {error && (
        <div className="glass-panel pointer-events-auto rounded-[12px] border-[var(--heat)] px-3 py-1.5 text-[11px] font-medium text-[var(--heat)]">
          {error}
        </div>
      )}
    </div>
  )
}
