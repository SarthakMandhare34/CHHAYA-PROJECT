import type { ReactNode } from 'react'
import { Link, useLocation } from 'react-router'
import {
  BookOpen,
  Building2,
  Compass,
  GitCompareArrows,
  Home,
  Moon,
  Sun,
  Trees,
} from 'lucide-react'

export interface AppNavItem {
  id: 'overview' | 'explore' | 'plantation' | 'organization' | 'compare' | 'method'
  label: string
  mobileLabel: string
  to: string
  icon: typeof Home
}

export function buildAppNavItems(querySuffix = ''): AppNavItem[] {
  const suffix = querySuffix ? (querySuffix.startsWith('?') ? querySuffix : `?${querySuffix}`) : ''
  return [
    { id: 'overview', label: 'Overview', mobileLabel: 'Overview', to: '/', icon: Home },
    { id: 'explore', label: 'Explore', mobileLabel: 'Explore', to: `/explore${suffix}`, icon: Compass },
    {
      id: 'plantation',
      label: 'Plantation zone',
      mobileLabel: 'Plantation',
      to: `/priority-zones${suffix}`,
      icon: Trees,
    },
    { id: 'organization', label: 'Organization', mobileLabel: 'Org', to: `/organization${suffix}`, icon: Building2 },
    { id: 'compare', label: 'Compare', mobileLabel: 'Compare', to: `/compare${suffix}`, icon: GitCompareArrows },
    { id: 'method', label: 'Method', mobileLabel: 'Method', to: '/method', icon: BookOpen },
  ]
}

export function isNavItemActive(item: AppNavItem, pathname: string): boolean {
  if (item.id === 'overview') return pathname === '/'
  if (item.id === 'explore') return pathname.startsWith('/explore')
  if (item.id === 'plantation') {
    return pathname.startsWith('/priority-zones') || pathname.startsWith('/plantation-zone')
  }
  if (item.id === 'organization') return pathname.startsWith('/organization')
  if (item.id === 'compare') return pathname.startsWith('/compare')
  if (item.id === 'method') return pathname.startsWith('/method')
  return false
}

export function FloatingBottomDock({ querySuffix = '' }: { querySuffix?: string }) {
  const { pathname } = useLocation()
  const items = buildAppNavItems(querySuffix)

  return (
    <nav
      aria-label="Mobile app navigation"
      className="pointer-events-none fixed inset-x-0 bottom-0 z-50 px-2.5 pb-[max(0.65rem,env(safe-area-inset-bottom))] md:hidden print:hidden"
    >
      <div className="glass-panel pointer-events-auto mx-auto grid max-w-md grid-cols-6 gap-1 rounded-[22px] p-1.5 shadow-2xl">
        {items.map((item) => {
          const Icon = item.icon
          const active = isNavItemActive(item, pathname)
          return (
            <Link
              key={item.id}
              to={item.to}
              aria-current={active ? 'page' : undefined}
              className={`explore-focus flex min-h-[48px] min-w-0 flex-col items-center justify-center gap-1 rounded-[15px] px-1 py-1.5 text-center transition ${
                active
                  ? 'neo-btn-accent font-semibold'
                  : 'text-[var(--ink-2)] hover:bg-[var(--surface-2)]/60 hover:text-[var(--ink)]'
              }`}
            >
              <Icon size={16} strokeWidth={active ? 2.2 : 1.85} className="shrink-0" />
              <span className="w-full truncate text-[9.5px] leading-none tracking-[-0.01em]">
                {item.mobileLabel}
              </span>
            </Link>
          )
        })}
      </div>
    </nav>
  )
}

interface FloatingAppNavProps {
  isDark: boolean
  onToggleTheme: () => void
  querySuffix?: string
  rightSlot?: ReactNode
  mobileTitle?: string
  maxWidthClass?: string
}

export function FloatingAppNav({
  isDark,
  onToggleTheme,
  querySuffix = '',
  rightSlot,
  mobileTitle,
  maxWidthClass = 'max-w-7xl',
}: FloatingAppNavProps) {
  const { pathname } = useLocation()
  const items = buildAppNavItems(querySuffix)
  const activeItem = items.find((item) => isNavItemActive(item, pathname))

  return (
    <>
      <div className="sticky top-3 z-40 mx-auto w-full px-3 sm:px-5 lg:px-6 print:hidden">
        <header
          className={`glass-panel mx-auto flex h-[56px] ${maxWidthClass} items-center justify-between gap-2 rounded-[20px] px-3.5 sm:h-[62px] sm:rounded-[22px] sm:px-5 md:grid md:grid-cols-[auto_1fr_auto] md:gap-3 lg:grid-cols-[1fr_auto_1fr]`}
        >
          <Link
            to="/"
            className="explore-focus font-display flex shrink-0 items-center justify-self-start text-[21px] font-extrabold leading-none tracking-[-0.07em] text-[#17282F] sm:text-[24px] dark:text-[#E9F6ED]"
          >
            छा<span className="text-[#1E5A41] dark:text-[#C6EF77]">YA</span>
          </Link>

          <span className="truncate rounded-full border border-[var(--line)] bg-[var(--surface-2)]/80 px-2.5 py-1 text-[11px] font-semibold text-[var(--ink)] md:hidden">
            {mobileTitle || activeItem?.label || 'CHHAYA'}
          </span>

          <nav
            aria-label="Primary"
            className="no-scrollbar hidden items-center justify-self-center gap-1 overflow-x-auto text-[12.5px] font-medium md:flex lg:gap-1.5 lg:text-[13px]"
          >
            {items.map((item) => {
              const active = isNavItemActive(item, pathname)
              return (
                <Link
                  key={item.id}
                  to={item.to}
                  aria-current={active ? 'page' : undefined}
                  className={`explore-focus inline-flex h-9 shrink-0 items-center whitespace-nowrap rounded-[11px] px-2.5 transition lg:px-3.5 ${
                    active
                      ? 'neo-btn-accent font-semibold'
                      : 'text-[var(--ink-2)] hover:bg-[var(--surface-2)]/75 hover:text-[var(--ink)]'
                  }`}
                >
                  {item.label}
                </Link>
              )
            })}
          </nav>

          <div className="flex shrink-0 items-center justify-self-end gap-2">
            {rightSlot}
            <button
              type="button"
              onClick={onToggleTheme}
              aria-label={isDark ? 'Switch to light theme' : 'Switch to dark theme'}
              className="neo-btn inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-[11px] text-[var(--ink)] hover:text-[var(--accent)]"
            >
              {isDark ? <Sun size={15} /> : <Moon size={15} />}
            </button>
          </div>
        </header>
      </div>

      <FloatingBottomDock querySuffix={querySuffix} />
    </>
  )
}
