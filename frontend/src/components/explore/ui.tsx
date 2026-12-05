import type { ButtonHTMLAttributes, ReactNode } from 'react'
import { HEAT_SCALE } from '../../data/exploreData'

/* -------------------------------------------------------------------------- */
/* NeoButton                                                                  */
/* -------------------------------------------------------------------------- */
interface NeoButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'secondary' | 'icon'
  children: ReactNode
}

/* From Uiverse.io by Uncannypotato69 - https://uiverse.io/Uncannypotato69/gentle-mule-75, MIT License, Copyright (c) Uncannypotato69 */
export function NeoButton({
  variant = 'secondary',
  className = '',
  children,
  ...props
}: NeoButtonProps) {
  const base =
    'group font-ibm inline-flex max-w-full min-w-0 items-center justify-center gap-2 font-medium duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] disabled:opacity-45 disabled:cursor-not-allowed'

  const variants = {
    primary:
      'neo-btn-accent min-h-[42px] sm:min-h-[44px] rounded-[14px] px-3.5 py-2 sm:px-4 sm:py-2.5 text-[13px] sm:text-[14px]',
    secondary:
      'neo-btn min-h-[42px] sm:min-h-[44px] rounded-[14px] px-3.5 py-2 sm:px-4 sm:py-2.5 text-[13px] sm:text-[14px] bg-[var(--surface)] text-[var(--ink)]',
    icon: 'neo-btn h-[42px] w-[42px] sm:h-[44px] sm:w-[44px] shrink-0 rounded-[14px] bg-[var(--surface)] text-[var(--ink)]',
  }

  return (
    <button
      type="button"
      className={`${base} ${variants[variant]} ${className}`}
      {...props}
    >
      <span className="inline-flex items-center justify-center gap-2 transition-transform duration-200 group-active:translate-y-[1px]">
        {children}
      </span>
    </button>
  )
}

/* -------------------------------------------------------------------------- */
/* SegmentedControl                                                           */
/* -------------------------------------------------------------------------- */
interface SegmentedOption<T extends string> {
  value: T
  label: string
}

interface SegmentedControlProps<T extends string> {
  options: SegmentedOption<T>[]
  value: T
  onChange: (value: T) => void
  ariaLabel: string
  size?: 'sm' | 'md'
}

export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  ariaLabel,
  size = 'md',
}: SegmentedControlProps<T>) {
  return (
    <div
      role="radiogroup"
      aria-label={ariaLabel}
      className="inset-field flex w-full max-w-full flex-wrap items-center gap-0.5 rounded-[14px] p-1 sm:flex-nowrap"
    >
      {options.map((opt) => {
        const active = opt.value === value
        return (
          <button
            key={opt.value}
            type="button"
            role="radio"
            aria-checked={active}
            onClick={() => onChange(opt.value)}
            className={`explore-focus font-ibm flex-1 min-w-0 truncate rounded-[10px] font-medium transition-all duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] ${
              size === 'sm' ? 'min-h-[34px] px-2 text-[11.5px] sm:text-[12px]' : 'min-h-[36px] px-2.5 text-[12px] sm:text-[13px]'
            } ${
              active
                ? 'neo-btn-accent font-semibold'
                : 'text-[var(--ink-2)] hover:text-[var(--ink)]'
            }`}
          >
            {opt.label}
          </button>
        )
      })}
    </div>
  )
}

/* -------------------------------------------------------------------------- */
/* InsetField                                                                 */
/* -------------------------------------------------------------------------- */
interface InsetFieldProps {
  children: ReactNode
  className?: string
}

export function InsetField({ children, className = '' }: InsetFieldProps) {
  return (
    <div className={`inset-field flex min-h-[44px] items-center rounded-[14px] px-3 ${className}`}>
      {children}
    </div>
  )
}

/* -------------------------------------------------------------------------- */
/* LayerSwitchRow                                                             */
/* -------------------------------------------------------------------------- */
interface LayerSwitchRowProps {
  label: string
  description?: string
  checked: boolean
  onChange: (next: boolean) => void
  dotColor?: string
}

export function LayerSwitchRow({
  label,
  description,
  checked,
  onChange,
  dotColor,
}: LayerSwitchRowProps) {
  return (
    <div className="flex min-h-[44px] items-center justify-between gap-3 py-1" title={description}>
      <div className="flex items-start gap-2.5">
        {dotColor && (
          <span
            className="mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full"
            style={{ backgroundColor: dotColor }}
            aria-hidden="true"
          />
        )}
        <div>
          <span className="font-ibm block text-[14px] font-medium text-[var(--ink)]">{label}</span>
          {description && (
            <span className="font-ibm block text-[11px] leading-tight text-[var(--ink-2)]">{description}</span>
          )}
        </div>
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={label}
        onClick={() => onChange(!checked)}
        className={`explore-focus relative inline-flex h-[26px] w-[46px] shrink-0 cursor-pointer items-center rounded-full border border-[var(--line)] shadow-[inset_0_1.5px_3px_rgba(0,0,0,0.16)] transition-colors duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] ${
          checked ? 'bg-[var(--accent)]' : 'bg-[var(--surface-2)]'
        }`}
      >
        <span
          className={`inline-block h-[18px] w-[18px] transform rounded-full shadow-[0_2px_5px_rgba(0,0,0,0.22)] transition-transform duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] ${
            checked ? 'translate-x-[22px] bg-[var(--on-accent)]' : 'translate-x-[3px] bg-[var(--surface)]'
          }`}
        />
      </button>
    </div>
  )
}

/* -------------------------------------------------------------------------- */
/* HeatLegend                                                                 */
/* -------------------------------------------------------------------------- */
const NDVI_CLASSES = [
  { range: '< 0.0', label: 'Non-vegetated / very low', color: '#6E4B2A' },
  { range: '0.0–0.2', label: 'Sparse vegetation / bare', color: '#E9D985' },
  { range: '0.2–0.4', label: 'Moderate vegetation', color: '#9CCB4B' },
  { range: '0.4–0.6', label: 'Healthy vegetation', color: '#2E8B57' },
  { range: '0.6–1.0', label: 'Dense vegetation', color: '#0B4F28' },
]

// Adapted from ee-palettes ColorBrewer RdYlBu (reversed: cool blue -> extreme red)
const LST_CLASSES = [
  { range: '< 30°C', label: 'Cooler surface', color: '#313695' },
  { range: '30–34°C', label: 'Low-moderate', color: '#74ADD1' },
  { range: '34–37°C', label: 'Moderate', color: '#FEE090' },
  { range: '37–40°C', label: 'Warm', color: '#FDAE61' },
  { range: '40–42°C', label: 'High heat', color: '#F46D43' },
  { range: '> 42°C', label: 'Extreme heat', color: '#A50026' },
]

export function HeatLegend({
  mode = 'lst',
  imageDates,
  dataSource,
}: {
  mode?: 'lst' | 'ndvi'
  imageDates?: { start: string; end: string } | null
  dataSource?: string | null
}) {
  const isNdvi = mode === 'ndvi'
  const gradient = isNdvi
    ? 'linear-gradient(90deg, #6E4B2A, #A68A5B, #E9D985, #9CCB4B, #2E8B57, #0B4F28)'
    : 'linear-gradient(90deg, #313695, #74ADD1, #FEE090, #FDAE61, #F46D43, #A50026)'
  const classes = isNdvi ? NDVI_CLASSES : LST_CLASSES

  return (
    <div className="space-y-2 rounded-[14px] border border-[var(--line)] bg-[var(--surface-2)] p-3">
      <div className="font-ibm flex items-center justify-between text-[11px] font-semibold text-[var(--ink)]">
        <span>{isNdvi ? 'NDVI Vegetation Index' : 'Land Surface Temperature'}</span>
        <span className="font-normal text-[var(--ink-2)]">
          {dataSource ?? (isNdvi ? 'Sentinel-2' : 'Landsat 8/9')}
        </span>
      </div>
      <div
        className="h-3 w-full rounded-full border border-[var(--line)]"
        style={{ background: gradient }}
        aria-hidden="true"
      />
      <div className="font-ibm flex items-center justify-between text-[11px] font-medium text-[var(--ink-2)]">
        <span>{isNdvi ? '-0.2 Non-veg' : '30°C Cooler'}</span>
        <span>{isNdvi ? 'Dense 0.8+' : 'Hotter 44°C'}</span>
      </div>
      <ul className="space-y-1 pt-1">
        {classes.map((c) => (
          <li key={c.range} className="font-ibm flex items-center justify-between text-[11px] text-[var(--ink-2)]">
            <span className="inline-flex items-center gap-1.5 text-[var(--ink)]">
              <span
                className="inline-block h-2.5 w-2.5 rounded-sm border border-[var(--line)]"
                style={{ backgroundColor: c.color }}
                aria-hidden="true"
              />
              {c.label}
            </span>
            <span className="tabular-nums">{c.range}</span>
          </li>
        ))}
      </ul>
      <p className="font-ibm text-[10px] leading-tight text-[var(--ink-2)]">
        {isNdvi
          ? 'Water & NoData masked transparent · Guidance ranges.'
          : 'Landsat surface skin temp (°C), clouds & shadows masked.'}
        {imageDates ? ` (${imageDates.start} to ${imageDates.end})` : ''}
      </p>
    </div>
  )
}

/* -------------------------------------------------------------------------- */
/* ScoreRing                                                                  */
/* -------------------------------------------------------------------------- */
interface ScoreRingProps {
  score: number
  label: string
}

export function ScoreRing({ score, label }: ScoreRingProps) {
  const radius = 34
  const circumference = 2 * Math.PI * radius
  const progress = Math.max(0, Math.min(100, score))
  const offset = circumference - (progress / 100) * circumference

  return (
    <div className="flex items-center gap-4 rounded-[16px] border border-[var(--line)] bg-[var(--surface-2)] p-3.5">
      <div className="relative flex h-20 w-20 shrink-0 items-center justify-center">
        <svg className="h-20 w-20 -rotate-90" viewBox="0 0 84 84" aria-hidden="true">
          <circle
            cx="42"
            cy="42"
            r={radius}
            fill="none"
            stroke="var(--line)"
            strokeWidth="7"
          />
          <circle
            cx="42"
            cy="42"
            r={radius}
            fill="none"
            stroke="var(--heat)"
            strokeWidth="7"
            strokeLinecap="round"
            strokeDasharray={circumference}
            strokeDashoffset={offset}
          />
        </svg>
        <div className="absolute inset-0 flex flex-col items-center justify-center">
          <span className="font-fraunces text-[26px] font-semibold leading-none text-[var(--ink)]">
            {score}
          </span>
        </div>
      </div>
      <div>
        <p className="font-ibm text-[11px] font-semibold uppercase tracking-[0.12em] text-[var(--ink-2)]">
          Health Score
        </p>
        <p className="font-fraunces text-[18px] font-semibold text-[var(--ink)]">
          {score} of 100
        </p>
        <p className="font-ibm text-[12px] font-medium text-[var(--heat)]">{label}</p>
      </div>
    </div>
  )
}

/* -------------------------------------------------------------------------- */
/* StatCard                                                                   */
/* -------------------------------------------------------------------------- */
interface StatCardProps {
  label: string
  value: string
  delta: string
  trend: 'up' | 'down'
  tone?: 'heat' | 'accent'
}

export function StatCard({
  label,
  value,
  delta,
  trend,
  tone = 'accent',
}: StatCardProps) {
  const arrow = trend === 'up' ? '▲' : '▼'
  const noteColor = tone === 'heat' ? 'text-[var(--heat)]' : 'text-[var(--accent)]'

  return (
    <div className="rounded-[16px] border border-[var(--line)] bg-[var(--surface-2)] p-3">
      <p className="font-ibm text-[11px] font-medium text-[var(--ink-2)]">{label}</p>
      <p className="font-fraunces mt-0.5 text-[24px] font-semibold leading-tight text-[var(--ink)]">
        {value}
      </p>
      <p className={`font-ibm mt-1 text-[11px] font-semibold ${noteColor}`}>
        {arrow} {delta}
      </p>
    </div>
  )
}

/* -------------------------------------------------------------------------- */
/* RankedList                                                                 */
/* -------------------------------------------------------------------------- */
interface RankedItem {
  id: string
  name: string
  secondary_label?: string | null
  valueLabel: string
  pct: number
}

interface RankedListProps {
  items: RankedItem[]
  onSelect?: (id: string) => void
}

export function RankedList({ items, onSelect }: RankedListProps) {
  return (
    <div className="space-y-2.5">
      {items.map((item, idx) => (
        <button
          key={item.id}
          type="button"
          onClick={() => onSelect?.(item.id)}
          className="explore-focus block w-full rounded-[12px] p-1.5 text-left transition-colors hover:bg-[var(--surface-2)]"
        >
          <div className="font-ibm flex items-center justify-between gap-2 text-[13px]">
            <span className="min-w-0">
              <span className="block truncate font-medium text-[var(--ink)]">
                {idx + 1}. {item.name}
              </span>
              {item.secondary_label && (
                <span className="block truncate text-[10px] text-[var(--ink-2)]">{item.secondary_label}</span>
              )}
            </span>
            <span className="shrink-0 font-semibold text-[var(--heat)]">{item.valueLabel}</span>
          </div>
          <div className="mt-1.5 h-2 w-full overflow-hidden rounded-full bg-[var(--surface-2)]">
            <div
              className="h-full rounded-full"
              style={{
                width: `${Math.max(12, Math.min(100, item.pct))}%`,
                backgroundColor: idx === 0 ? HEAT_SCALE[5] : idx === 1 ? HEAT_SCALE[4] : HEAT_SCALE[3],
              }}
            />
          </div>
        </button>
      ))}
    </div>
  )
}

/* -------------------------------------------------------------------------- */
/* IsoTerrainPreview                                                          */
/* -------------------------------------------------------------------------- */
interface IsoTerrainPreviewProps {
  onOpen3D: () => void
  is3D: boolean
}

export function IsoTerrainPreview({ onOpen3D, is3D }: IsoTerrainPreviewProps) {
  return (
    <div className="explore-panel p-4">
      <div className="flex items-center justify-between gap-2">
        <h3 className="font-fraunces text-[18px] font-semibold text-[var(--ink)]">
          3D heat terrain
        </h3>
        <NeoButton
          variant="secondary"
          onClick={onOpen3D}
          className="min-h-[36px] px-3 py-1.5 text-[12px]"
        >
          {is3D ? '3D Active' : 'Open 3D'}
        </NeoButton>
      </div>

      {/* Isometric extruded blocks */}
      <div className="mt-3 flex items-center justify-center rounded-[14px] border border-[var(--line)] bg-[var(--surface-2)] py-3">
        <svg viewBox="0 0 220 96" className="h-20 w-full max-w-[220px]" aria-hidden="true">
          {[
            { x: 34, h: 24, color: HEAT_SCALE[1] },
            { x: 64, h: 38, color: HEAT_SCALE[2] },
            { x: 94, h: 58, color: HEAT_SCALE[5] },
            { x: 124, h: 46, color: HEAT_SCALE[4] },
            { x: 154, h: 30, color: HEAT_SCALE[3] },
            { x: 184, h: 20, color: HEAT_SCALE[0] },
          ].map((b, i) => {
            const topY = 82 - b.h
            return (
              <g key={i}>
                <polygon
                  points={`${b.x},${topY} ${b.x + 12},${topY - 6} ${b.x + 24},${topY} ${b.x + 12},${topY + 6}`}
                  fill={b.color}
                  opacity="0.95"
                />
                <polygon
                  points={`${b.x},${topY} ${b.x + 12},${topY + 6} ${b.x + 12},82 ${b.x},76`}
                  fill={b.color}
                  opacity="0.8"
                />
                <polygon
                  points={`${b.x + 12},${topY + 6} ${b.x + 24},${topY} ${b.x + 24},76 ${b.x + 12},82`}
                  fill={b.color}
                  opacity="0.65"
                />
              </g>
            )
          })}
        </svg>
      </div>

      <p className="font-ibm mt-2.5 text-[12px] text-[var(--ink-2)]">
        Taller, redder blocks are hotter wards.
      </p>
    </div>
  )
}

/* -------------------------------------------------------------------------- */
/* BottomSheet (Mobile)                                                       */
/* -------------------------------------------------------------------------- */
interface BottomSheetProps {
  expanded: boolean
  onToggle: () => void
  children: ReactNode
}

export function BottomSheet({ expanded, onToggle, children }: BottomSheetProps) {
  return (
    <div
      className={`explore-panel fixed inset-x-2.5 bottom-[max(4.9rem,calc(env(safe-area-inset-bottom)+4.35rem))] z-30 rounded-[26px] transition-all duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] lg:hidden ${
        expanded ? 'max-h-[calc(78dvh-5rem)] overflow-y-auto' : 'max-h-[192px] overflow-hidden'
      }`}
    >
      <button
        type="button"
        onClick={onToggle}
        aria-label={expanded ? 'Collapse city insights' : 'Expand city insights'}
        className="explore-focus flex w-full items-center justify-center py-2.5"
      >
        <span className="h-1.5 w-10 rounded-full bg-[var(--line)]" />
      </button>
      <div className="px-4 pb-4">{children}</div>
    </div>
  )
}
