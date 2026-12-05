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
    <div className="pointer-events-none absolute left-3 top-[118px] z-20 flex flex-col gap-1.5 md:left-[376px] md:top-20">
      <div className="pointer-events-auto flex items-center gap-1 rounded-[16px] border border-[var(--line)] bg-[var(--surface)] p-1 shadow-md">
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
              className={`explore-focus flex h-8 w-8 items-center justify-center rounded-[10px] transition-colors ${
                active
                  ? 'bg-[var(--accent)] text-[var(--on-accent)]'
                  : 'text-[var(--ink-2)] hover:bg-[var(--surface-2)] hover:text-[var(--ink)]'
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
          className="explore-focus flex h-8 w-8 items-center justify-center rounded-[10px] text-[var(--ink-2)] hover:bg-[var(--surface-2)] hover:text-[var(--ink)]"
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
            className="explore-focus flex h-8 w-8 items-center justify-center rounded-[10px] text-[var(--heat)] hover:bg-[var(--surface-2)]"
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
            className="explore-focus flex h-8 w-8 items-center justify-center rounded-[10px] text-[var(--ink-2)] hover:bg-[var(--surface-2)]"
          >
            <X size={15} />
          </button>
        )}
      </div>

      {mode !== 'none' && (
        <div className="pointer-events-auto rounded-[12px] border border-[var(--line)] bg-[var(--surface)] px-3 py-1.5 text-[11px] text-[var(--ink-2)] shadow-sm">
          {mode === 'polygon' && 'Click to add points, double-click to finish (Esc to cancel)'}
          {mode === 'rectangle' && 'Click two opposite corners to draw rectangle (Esc to cancel)'}
          {mode === 'circle' && 'Click centre, then click edge to set radius (Esc to cancel)'}
        </div>
      )}

      {areaKm2 !== null && (
        <div className="pointer-events-auto rounded-[12px] border border-[var(--line)] bg-[var(--surface)] px-3 py-1 text-[11px] font-medium text-[var(--ink)] shadow-sm">
          Selected area: {areaKm2 < 1 ? `${(areaKm2 * 100).toFixed(1)} ha` : `${areaKm2.toFixed(2)} km²`}
        </div>
      )}

      {error && (
        <div className="pointer-events-auto rounded-[12px] border border-[var(--heat)] bg-[var(--surface)] px-3 py-1.5 text-[11px] font-medium text-[var(--heat)] shadow-sm">
          {error}
        </div>
      )}
    </div>
  )
}
