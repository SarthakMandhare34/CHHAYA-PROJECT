import { useState } from 'react'

interface TrendPoint {
  month: string
  ndvi: number
  temp: number
}

interface TrendChartProps {
  data: TrendPoint[]
}

export default function TrendChart({ data }: TrendChartProps) {
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null)

  if (!data.length) return null

  const width = 280
  const height = 118
  const padL = 26
  const padR = 26
  const padT = 12
  const padB = 14
  const plotW = width - padL - padR
  const plotH = height - padT - padB

  const ndviVals = data.map((d) => d.ndvi)
  const tempVals = data.map((d) => d.temp)

  const rawNdviMin = Math.min(...ndviVals)
  const rawNdviMax = Math.max(...ndviVals)
  const ndviPad = Math.max(0.02, (rawNdviMax - rawNdviMin) * 0.15)
  const ndviMin = rawNdviMin - ndviPad
  const ndviMax = rawNdviMax + ndviPad
  const ndviSpan = Math.max(0.05, ndviMax - ndviMin)

  const rawTempMin = Math.min(...tempVals)
  const rawTempMax = Math.max(...tempVals)
  const tempPad = Math.max(0.8, (rawTempMax - rawTempMin) * 0.15)
  const tempMin = rawTempMin - tempPad
  const tempMax = rawTempMax + tempPad
  const tempSpan = Math.max(2, tempMax - tempMin)

  const coords = data.map((d, i) => {
    const x = padL + (i / Math.max(1, data.length - 1)) * plotW
    const ndviY = height - padB - ((d.ndvi - ndviMin) / ndviSpan) * plotH
    const tempY = height - padB - ((d.temp - tempMin) / tempSpan) * plotH
    return {
      ...d,
      x,
      ndviY: Math.max(padT, Math.min(height - padB, ndviY)),
      tempY: Math.max(padT, Math.min(height - padB, tempY)),
    }
  })

  const ndviPoints = coords.map((c) => `${c.x.toFixed(1)},${c.ndviY.toFixed(1)}`).join(' ')
  const tempPoints = coords.map((c) => `${c.x.toFixed(1)},${c.tempY.toFixed(1)}`).join(' ')
  const activePoint = hoveredIdx !== null ? coords[hoveredIdx] ?? null : null

  return (
    <div className="inset-field rounded-[16px] p-3">
      <div className="mb-2 flex items-center justify-between gap-2">
        <p className="font-ibm text-[12px] font-semibold text-[var(--ink)]">12-month NDVI vs temp</p>
        <div className="font-ibm flex items-center gap-3 text-[11px] text-[var(--ink-2)]">
          <span className="inline-flex items-center gap-1">
            <span className="inline-block h-0.5 w-3 bg-[var(--accent)]" />
            NDVI
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="inline-block h-0.5 w-3 border-t-2 border-dashed border-[var(--heat)]" />
            Temp
          </span>
        </div>
      </div>

      {/* Live readout bar for hovered/selected month or overall observed range */}
      <div className="mb-1.5 flex items-center justify-between rounded-[8px] bg-[var(--surface)] px-2.5 py-1 font-ibm text-[10.5px] tabular-nums">
        {activePoint ? (
          <>
            <span className="font-semibold text-[var(--ink)]">{activePoint.month}</span>
            <span className="text-[var(--accent)] font-semibold">NDVI {activePoint.ndvi.toFixed(2)}</span>
            <span className="text-[var(--heat)] font-semibold">{activePoint.temp.toFixed(1)} °C</span>
          </>
        ) : (
          <>
            <span className="text-[var(--ink-2)]">Hover a month</span>
            <span className="text-[var(--accent)]">
              NDVI {rawNdviMin.toFixed(2)}–{rawNdviMax.toFixed(2)}
            </span>
            <span className="text-[var(--heat)]">
              {rawTempMin.toFixed(1)}–{rawTempMax.toFixed(1)} °C
            </span>
          </>
        )}
      </div>

      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="h-28 w-full select-none overflow-visible"
        role="img"
        aria-label="12-month NDVI and temperature trend chart"
        onMouseLeave={() => setHoveredIdx(null)}
      >
        {/* Baseline */}
        <line
          x1={padL}
          y1={height - padB}
          x2={width - padR}
          y2={height - padB}
          stroke="var(--line)"
          strokeWidth="1"
        />

        {/* Left axis labels (NDVI) */}
        <text x={2} y={padT + 4} fontSize="8" fill="var(--accent)" className="font-mono">
          {rawNdviMax.toFixed(2)}
        </text>
        <text x={2} y={height - padB} fontSize="8" fill="var(--accent)" className="font-mono">
          {rawNdviMin.toFixed(2)}
        </text>

        {/* Right axis labels (Temp °C) */}
        <text x={width - 2} y={padT + 4} fontSize="8" textAnchor="end" fill="var(--heat)" className="font-mono">
          {rawTempMax.toFixed(0)}°
        </text>
        <text x={width - 2} y={height - padB} fontSize="8" textAnchor="end" fill="var(--heat)" className="font-mono">
          {rawTempMin.toFixed(0)}°
        </text>

        {activePoint && (
          <line
            x1={activePoint.x}
            y1={padT - 2}
            x2={activePoint.x}
            y2={height - padB}
            stroke="var(--line)"
            strokeWidth="1"
            strokeDasharray="2 2"
          />
        )}

        <polyline
          fill="none"
          stroke="var(--accent)"
          strokeWidth="2.1"
          strokeLinecap="round"
          strokeLinejoin="round"
          points={ndviPoints}
        />
        <polyline
          fill="none"
          stroke="var(--heat)"
          strokeWidth="1.9"
          strokeDasharray="5 3"
          strokeLinecap="round"
          strokeLinejoin="round"
          points={tempPoints}
        />

        {coords.map((c, i) => {
          const isActive = hoveredIdx === i
          return (
            <g key={c.month}>
              <circle
                cx={c.x}
                cy={c.ndviY}
                r={isActive ? 3.5 : 2}
                fill="var(--accent)"
              />
              <circle
                cx={c.x}
                cy={c.tempY}
                r={isActive ? 3.5 : 2}
                fill="var(--heat)"
              />
              <rect
                x={c.x - plotW / (data.length * 2)}
                y={0}
                width={plotW / Math.max(1, data.length)}
                height={height}
                fill="transparent"
                className="cursor-crosshair"
                onMouseEnter={() => setHoveredIdx(i)}
                onFocus={() => setHoveredIdx(i)}
              />
            </g>
          )
        })}
      </svg>

      {/* Aligned month labels */}
      <div className="font-ibm mt-1 grid grid-cols-6 gap-1 text-center text-[9.5px] text-[var(--ink-2)]">
        {data
          .filter((_, i) => i % 2 === 0 || i === data.length - 1)
          .slice(0, 6)
          .map((d) => (
            <span key={d.month} className="truncate">
              {d.month}
            </span>
          ))}
      </div>
    </div>
  )
}
