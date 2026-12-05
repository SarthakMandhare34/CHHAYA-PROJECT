interface TrendPoint {
  month: string
  ndvi: number
  temp: number
}

interface TrendChartProps {
  data: TrendPoint[]
}

export default function TrendChart({ data }: TrendChartProps) {
  const width = 280
  const height = 112
  const padX = 14
  const padY = 14

  const ndviPoints = data
    .map((d, i) => {
      const x = padX + (i / Math.max(1, data.length - 1)) * (width - padX * 2)
      const y = height - padY - ((d.ndvi - 0.1) / 0.4) * (height - padY * 2)
      return `${x.toFixed(1)},${Math.max(padY, Math.min(height - padY, y)).toFixed(1)}`
    })
    .join(' ')

  const tempPoints = data
    .map((d, i) => {
      const x = padX + (i / Math.max(1, data.length - 1)) * (width - padX * 2)
      const y = height - padY - ((d.temp - 26) / 16) * (height - padY * 2)
      return `${x.toFixed(1)},${Math.max(padY, Math.min(height - padY, y)).toFixed(1)}`
    })
    .join(' ')

  return (
    <div className="rounded-[16px] border border-[var(--line)] bg-[var(--surface-2)] p-3">
      <div className="mb-2 flex items-center justify-between">
        <p className="font-ibm text-[12px] font-semibold text-[var(--ink)]">
          12-month NDVI vs temp
        </p>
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

      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="h-24 w-full"
        role="img"
        aria-label="12-month NDVI and temperature trend chart"
      >
        <line
          x1={padX}
          y1={height - padY}
          x2={width - padX}
          y2={height - padY}
          stroke="var(--line)"
          strokeWidth="1"
        />
        <polyline
          fill="none"
          stroke="var(--accent)"
          strokeWidth="2.2"
          strokeLinecap="round"
          strokeLinejoin="round"
          points={ndviPoints}
        />
        <polyline
          fill="none"
          stroke="var(--heat)"
          strokeWidth="2"
          strokeDasharray="5 4"
          strokeLinecap="round"
          strokeLinejoin="round"
          points={tempPoints}
        />
      </svg>

      <div className="font-ibm mt-1 flex justify-between px-1 text-[10px] text-[var(--ink-2)]">
        {data.map((d, i) => (
          <span key={i}>{d.month}</span>
        ))}
      </div>
    </div>
  )
}
