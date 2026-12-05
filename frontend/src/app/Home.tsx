import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { Link } from 'react-router'
import {
  ArrowRight,
  BarChart3,
  BookOpen,
  Building2,
  CheckCircle2,
  ChevronDown,
  Database,
  Download,
  FileText,
  GraduationCap,
  Handshake,
  HelpCircle,
  Hospital,
  Landmark,
  Layers3,
  Leaf,
  Map,
  MapPin,
  Menu,
  Moon,
  Network,
  Sprout,
  Sun,
  Thermometer,
  TrendingUp,
  Trees,
  Users,
  X,
} from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { FloatingBottomDock, buildAppNavItems } from '../components/FloatingAppNav'
import { HeroEarthBackground } from '../components/HeroEarthBackground'

const primaryFeatures = [
  {
    icon: Thermometer,
    title: 'Heat Analysis',
    description: 'Identify urban heat islands using LST data',
  },
  {
    icon: Leaf,
    title: 'Vegetation Mapping',
    description: 'Analyze vegetation density with NDVI',
  },
  {
    icon: Sprout,
    title: 'Smart Planning',
    description: 'Get tree recommendations and budget estimates',
  },
]

const steps = [
  {
    title: 'Analyze',
    description: 'Combine satellite, climate, and land-use data.',
  },
  {
    title: 'Identify',
    description: 'Pinpoint heat hotspots and vegetation gaps.',
  },
  {
    title: 'Plan',
    description: 'Build targeted, budget-aware greening plans.',
  },
  {
    title: 'Monitor',
    description: 'Track outcomes and improve impact over time.',
  },
]

const platformFeatures = [
  {
    icon: Map,
    title: 'Interactive Heat & Vegetation Maps',
    description:
      'Explore layered spatial data to understand neighborhood-level climate conditions.',
  },
  {
    icon: BarChart3,
    title: 'Area Analysis & Insights',
    description:
      'Generate clear, decision-ready summaries for any selected urban area.',
  },
  {
    icon: Sprout,
    title: 'Plantation Planner',
    description:
      'Design practical plantation strategies based on site conditions and budget.',
  },
  {
    icon: Database,
    title: 'Native Tree Database',
    description:
      'Choose climate-resilient native species suited to local habitats.',
  },
  {
    icon: Handshake,
    title: 'Partner Network',
    description:
      'Connect planners, communities, experts, and implementation partners.',
  },
  {
    icon: TrendingUp,
    title: 'Impact Monitoring',
    description:
      'Measure canopy growth, cooling benefits, and ecological performance.',
  },
]

const audiences = [
  { icon: Building2, label: 'Municipal Authorities' },
  { icon: Map, label: 'Urban Planners' },
  { icon: Leaf, label: 'Environmental Organizations' },
  { icon: Users, label: 'NGOs & Community Groups' },
  { icon: Network, label: 'CSR Teams' },
  { icon: BarChart3, label: 'Researchers & Academics' },
]

const useCases = [
  {
    icon: GraduationCap,
    tag: 'Education',
    title: 'Cool a School Campus',
    description:
      'Find overheated playgrounds and walkways, then identify the best places for shade trees.',
    result: 'Safer outdoor spaces for students',
  },
  {
    icon: Hospital,
    tag: 'Neighborhoods',
    title: 'Protect a Vulnerable Community',
    description:
      'Locate streets where high heat and low tree cover affect elderly residents and children most.',
    result: 'Target action where it matters',
  },
  {
    icon: Landmark,
    tag: 'City planning',
    title: 'Plan a Plantation Drive',
    description:
      'Compare wards, allocate planting budgets, and choose native species for each local condition.',
    result: 'A practical city-wide roadmap',
  },
]

const journeySteps = [
  {
    label: 'Satellite',
    title: 'Start with the city',
    description: 'View current streets, buildings, open spaces, and existing green cover.',
  },
  {
    label: 'Heat',
    title: 'Reveal heat stress',
    description: 'Warm colors show surfaces that absorb and retain the most heat.',
  },
  {
    label: 'Vegetation',
    title: 'Find green gaps',
    description: 'See where healthy vegetation exists and where shade is missing.',
  },
  {
    label: 'Priority',
    title: 'Choose where to act',
    description: 'CHHAYA highlights locations where new trees can create the most impact.',
  },
]

const navItems = [
  { label: 'See It in Action', href: '#insight' },
  { label: 'How It Works', href: '#process' },
  { label: 'Features', href: '#features' },
  { label: 'Use Cases', href: '#use-cases' },
]

function Brand({ footer = false }: { footer?: boolean }) {
  return (
    <span
      className="font-display font-extrabold tracking-[-0.07em] text-[#17282F] dark:text-[#E9F6ED]"
      aria-label="CHHAYA"
    >
      छा
      <span
        className={
          footer
            ? 'text-[#1E5A41] dark:text-[#BBF8D6]'
            : 'text-[#1E5A41] dark:text-[#C6EF77]'
        }
      >
        YA
      </span>
    </span>
  )
}

function IconBadge({
  icon: Icon,
  size = 'large',
}: {
  icon: LucideIcon
  size?: 'small' | 'large'
}) {
  return (
    <div
      className={`flex shrink-0 items-center justify-center rounded-2xl bg-[#BBF8D6] text-[#1E5A41] shadow-[3px_3px_8px_rgba(23,40,47,0.1),-3px_-3px_8px_rgba(255,255,255,0.85)] dark:bg-[#1E5A41]/60 dark:text-[#C6EF77] dark:shadow-none dark:ring-1 dark:ring-[#BBF8D6]/20 ${
        size === 'large' ? 'h-14 w-14' : 'h-11 w-11'
      }`}
    >
      <Icon size={size === 'large' ? 25 : 20} strokeWidth={1.8} />
    </div>
  )
}

function Reveal({
  children,
  className = '',
  delay = 0,
}: {
  children: ReactNode
  className?: string
  delay?: number
}) {
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const element = ref.current
    if (!element) return

    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          element.classList.add('is-visible')
          observer.unobserve(element)
        }
      },
      { threshold: 0.12 },
    )

    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  return (
    <div
      ref={ref}
      className={`reveal ${className}`}
      style={{ '--reveal-delay': `${delay}ms` } as React.CSSProperties}
    >
      {children}
    </div>
  )
}

function InfoTip({ text }: { text: string }) {
  return (
    <span className="group/tooltip relative inline-flex">
      <button
        type="button"
        className="inline-flex h-5 w-5 items-center justify-center rounded-full text-[#344C44] transition-colors hover:bg-[#BBF8D6] hover:text-[#1E5A41] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1E5A41]/40 dark:text-[#C7DFD2] dark:hover:bg-[#1E5A41] dark:hover:text-[#C6EF77]"
        aria-label={text}
      >
        <HelpCircle size={14} />
      </button>
      <span
        role="tooltip"
        className="pointer-events-none absolute bottom-full left-1/2 z-30 mb-2 w-56 -translate-x-1/2 translate-y-1 rounded-xl bg-[#17282F] px-3 py-2 text-center text-[11px] font-medium leading-5 text-[#E9F6ED] opacity-0 shadow-xl ring-1 ring-[#BBF8D6]/20 transition-all group-hover/tooltip:translate-y-0 group-hover/tooltip:opacity-100 group-focus-within/tooltip:translate-y-0 group-focus-within/tooltip:opacity-100 dark:bg-[#0F1B20]"
      >
        {text}
      </span>
    </span>
  )
}

function SectionHeading({
  eyebrow,
  title,
  description,
}: {
  eyebrow: string
  title: React.ReactNode
  description: string
}) {
  return (
    <div className="mx-auto mb-12 max-w-2xl text-center md:mb-16">
      <p className="mb-3 text-xs font-bold uppercase tracking-[0.2em] text-[#1E5A41] dark:text-[#C6EF77]">
        {eyebrow}
      </p>
      <h2 className="font-display text-3xl font-semibold tracking-[-0.035em] text-[#17282F] dark:text-[#E9F6ED] sm:text-4xl">
        {title}
      </h2>
      <p className="mt-4 text-base leading-7 text-[#344C44] dark:text-[#C7DFD2]">
        {description}
      </p>
    </div>
  )
}

export function Home() {
  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    if (typeof window === 'undefined') return 'light'
    const saved = window.localStorage.getItem('chhaya-theme')
    if (saved === 'light' || saved === 'dark') return saved
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
  })
  const [menuOpen, setMenuOpen] = useState(false)
  const [journeyStep, setJourneyStep] = useState(0)
  const [mapTouched, setMapTouched] = useState(false)
  const [selectedArea, setSelectedArea] = useState('Shivaji Nagar')
  const [reportOpen, setReportOpen] = useState(false)
  const [scrollProgress, setScrollProgress] = useState(0)
  const [activeSection, setActiveSection] = useState('')

  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark')
    window.localStorage.setItem('chhaya-theme', theme)
  }, [theme])

  useEffect(() => {
    if (mapTouched) return
    const timer = window.setInterval(
      () => setJourneyStep((step) => (step + 1) % journeySteps.length),
      2600,
    )
    return () => window.clearInterval(timer)
  }, [mapTouched])

  useEffect(() => {
    const onScroll = () => {
      const available = document.documentElement.scrollHeight - window.innerHeight
      setScrollProgress(available > 0 ? (window.scrollY / available) * 100 : 0)

      const current = [...navItems]
        .reverse()
        .find(({ href }) => {
          const section = document.querySelector(href)
          return section && section.getBoundingClientRect().top <= 140
        })
      setActiveSection(current?.href ?? '')
    }

    onScroll()
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => window.removeEventListener('scroll', onScroll)
  }, [])

  useEffect(() => {
    if (!reportOpen) return
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setReportOpen(false)
    }
    window.addEventListener('keydown', closeOnEscape)
    return () => window.removeEventListener('keydown', closeOnEscape)
  }, [reportOpen])

  const toggleTheme = () => {
    setTheme((prev) => (prev === 'light' ? 'dark' : 'light'))
  }

  return (
    <div className="min-h-screen bg-[#FAFBFD] text-[#17282F] transition-colors duration-300 dark:bg-[#17282F] dark:text-[#E9F6ED]">
      <header className="fixed inset-x-0 top-3 z-50 px-3 sm:px-5 lg:px-6">
        <div className="glass-panel relative mx-auto flex h-[60px] max-w-7xl items-center justify-between gap-2 overflow-hidden rounded-[22px] px-4 sm:px-5 md:grid md:grid-cols-[auto_1fr_auto] md:gap-3 lg:grid-cols-[1fr_auto_1fr]">
          <div
            className="absolute bottom-0 left-0 h-0.5 bg-[#1E5A41] transition-[width] duration-150 dark:bg-[#C6EF77]"
            style={{ width: `${scrollProgress}%` }}
            aria-hidden="true"
          />
          <a href="#top" className="justify-self-start text-[1.5rem] leading-none sm:text-[1.7rem]" aria-label="CHHAYA home">
            <Brand />
          </a>

          <nav className="no-scrollbar hidden items-center justify-self-center gap-1 overflow-x-auto text-[12.5px] font-medium md:flex lg:gap-1.5 lg:text-[13px]" aria-label="Main navigation">
            {buildAppNavItems().map((item) => {
              const active = item.id === 'overview'
              return (
                <Link
                  key={item.id}
                  to={item.to}
                  aria-current={active ? 'page' : undefined}
                  className={`inline-flex h-9 shrink-0 items-center whitespace-nowrap rounded-[11px] px-2.5 transition lg:px-3.5 ${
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

          <div className="hidden items-center justify-self-end gap-2.5 md:flex">
            <button
              type="button"
              onClick={toggleTheme}
              aria-label={theme === 'light' ? 'Switch to dark mode' : 'Switch to light mode'}
              title={theme === 'light' ? 'Switch to dark mode' : 'Switch to light mode'}
              className="neo-btn flex h-9 w-9 cursor-pointer items-center justify-center rounded-[11px] text-[var(--ink)]"
            >
              {theme === 'light' ? <Moon size={16} /> : <Sun size={16} />}
            </button>

            <button
              type="button"
              onClick={() => setReportOpen(true)}
              className="neo-btn-accent hidden cursor-pointer rounded-[12px] px-4 py-2 text-[12.5px] font-semibold xl:inline-flex"
            >
              Sample Report
            </button>
          </div>

          <div className="flex items-center gap-2 md:hidden">
            <button
              type="button"
              onClick={toggleTheme}
              aria-label={theme === 'light' ? 'Switch to dark mode' : 'Switch to light mode'}
              className="neo-btn flex h-9 w-9 cursor-pointer items-center justify-center rounded-[11px] text-[var(--ink)]"
            >
              {theme === 'light' ? <Moon size={16} /> : <Sun size={16} />}
            </button>

            <button
              type="button"
              className="neo-btn flex h-9 w-9 cursor-pointer items-center justify-center rounded-[11px] text-[var(--ink)]"
              onClick={() => setMenuOpen((open) => !open)}
              aria-expanded={menuOpen}
              aria-label={menuOpen ? 'Close navigation' : 'Open navigation'}
            >
              {menuOpen ? <X size={18} /> : <Menu size={18} />}
            </button>
          </div>
        </div>

        {menuOpen && (
          <nav className="glass-panel mx-auto mt-2 max-w-7xl rounded-[20px] p-4 md:hidden">
            <div className="flex flex-col gap-1.5">
              {navItems.map((item) => (
                <a
                  key={item.href}
                  href={item.href}
                  onClick={() => setMenuOpen(false)}
                  className={`rounded-xl px-4 py-2.5 text-sm font-semibold transition-colors ${
                    activeSection === item.href
                      ? 'bg-[#BBF8D6]/50 text-[#1E5A41] dark:bg-[#1E5A41]/60 dark:text-[#C6EF77]'
                      : 'text-[#17282F] hover:bg-[#BBF8D6]/40 hover:text-[#1E5A41] dark:text-[#E9F6ED] dark:hover:bg-[#1B2F37] dark:hover:text-[#C6EF77]'
                  }`}
                >
                  {item.label}
                </a>
              ))}
              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false)
                  setReportOpen(true)
                }}
                className="neo-btn-accent mt-2 cursor-pointer rounded-full px-5 py-3 text-sm font-semibold"
              >
                View Sample Report
              </button>
            </div>
          </nav>
        )}
      </header>

      <FloatingBottomDock />

      <main>
        <section
          id="top"
          className="relative flex min-h-[100svh] scroll-mt-20 items-center justify-center overflow-hidden bg-[#FAFBFD] px-5 pb-24 pt-32 dark:bg-[#17282F] sm:px-8"
        >
          <HeroEarthBackground />
          <div className="hero-enter relative z-10 mx-auto max-w-5xl text-center">
            <p className="mb-5 text-xs font-bold uppercase tracking-[0.28em] text-[#344C44] dark:text-[#BBF8D6]">
              Climate intelligence for resilient cities
            </p>
            <h1 className="font-display text-[clamp(5rem,15vw,10rem)] font-extrabold leading-[0.9] tracking-[-0.08em] text-[#17282F] dark:text-[#E9F6ED]">
              छा<span className="text-[#1E5A41] dark:text-[#C6EF77]">YA</span>
            </h1>
            <p className="mt-7 text-xs font-bold tracking-[0.42em] text-[#344C44] dark:text-[#9EBCB0]">
              CHHAYA
            </p>
            <h2 className="mx-auto mt-8 max-w-3xl font-display text-2xl font-semibold leading-tight tracking-[-0.03em] text-[#17282F] dark:text-[#E9F6ED] sm:text-3xl md:text-4xl">
              Climate &amp; Habitat Health Analytics for Urban Adaptation
            </h2>
            <p className="mx-auto mt-5 max-w-2xl text-base leading-7 text-[#344C44] dark:text-[#C7DFD2] sm:text-lg">
              Transform environmental data into actionable insights for
              sustainable urban greening.
            </p>
            <div className="mt-9 flex flex-col items-center justify-center gap-4 sm:flex-row">
              <Link
                to="/explore"
                className="neu-btn-primary group inline-flex w-full items-center justify-center gap-2 rounded-full px-7 py-3.5 text-sm font-semibold sm:w-auto"
              >
                Explore Platform
                <ArrowRight
                  size={17}
                  className="transition-transform group-hover:translate-x-1"
                />
              </Link>
              <a
                href="#about"
                className="neu-btn-secondary inline-flex w-full items-center justify-center rounded-full px-7 py-3.5 text-sm font-semibold sm:w-auto"
              >
                Learn More
              </a>
            </div>
            <div className="mt-8 flex flex-wrap items-center justify-center gap-x-5 gap-y-2 text-xs font-semibold text-[#344C44] dark:text-[#C7DFD2]">
              {['No GIS expertise needed', 'Neighborhood-level insights', 'Action-ready plans'].map(
                (item) => (
                  <span key={item} className="inline-flex items-center gap-1.5">
                    <CheckCircle2 size={14} className="text-[#1E5A41] dark:text-[#C6EF77]" />
                    {item}
                  </span>
                ),
              )}
            </div>
          </div>
          <a
            href="#about"
            aria-label="Scroll to learn more"
            className="absolute bottom-24 left-1/2 z-10 flex -translate-x-1/2 flex-col items-center gap-1.5 text-[10px] font-bold uppercase tracking-[0.2em] text-[#344C44] md:bottom-7 dark:text-[#9EBCB0]"
          >
            Scroll
            <ChevronDown size={19} className="animate-bounce text-[#1E5A41] dark:text-[#C6EF77]" />
          </a>
        </section>

        <section
          id="insight"
          className="scroll-mt-16 overflow-hidden border-y border-[#17282F]/10 bg-[#F2F6F9] px-5 py-20 dark:border-[#BBF8D6]/10 dark:bg-[#132228] sm:px-8 md:py-28 lg:px-12"
        >
          <div className="mx-auto grid max-w-7xl items-center gap-12 lg:grid-cols-[0.85fr_1.15fr] lg:gap-16">
            <Reveal>
              <p className="mb-3 text-xs font-bold uppercase tracking-[0.2em] text-[#1E5A41] dark:text-[#C6EF77]">
                See your city differently
              </p>
              <h2 className="font-display text-3xl font-semibold tracking-[-0.04em] text-[#17282F] dark:text-[#E9F6ED] sm:text-4xl md:text-5xl">
                Complex climate data,
                <span className="block text-[#1E5A41] dark:text-[#C6EF77]">
                  made easy to act on.
                </span>
              </h2>
              <p className="mt-5 max-w-xl text-base leading-7 text-[#344C44] dark:text-[#C7DFD2]">
                CHHAYA turns satellite images and environmental measurements into a
                simple visual story: where heat is highest, where green cover is
                missing, and what your team can do next.
              </p>

              <div className="mt-8">
                <div className="mb-4 flex items-center gap-2">
                  <span className="text-xs font-bold uppercase tracking-[0.14em] text-[#344C44] dark:text-[#BBF8D6]">
                    Animated data journey
                  </span>
                  <InfoTip text="The preview advances automatically. Select any stage to explore it at your own pace." />
                </div>
                <div className="space-y-2.5">
                  {journeySteps.map((step, index) => (
                    <button
                      type="button"
                      key={step.label}
                      onClick={() => {
                        setJourneyStep(index)
                        setMapTouched(true)
                      }}
                      className={`group flex w-full cursor-pointer gap-3 rounded-2xl p-3.5 text-left transition-all ${
                        journeyStep === index
                          ? 'neu-card'
                          : 'hover:bg-[#FAFBFD]/70 dark:hover:bg-[#1B2F37]/60'
                      }`}
                    >
                      <span
                        className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-xs font-bold transition-colors ${
                          journeyStep === index
                            ? 'bg-[#1E5A41] text-[#E9F6ED] dark:bg-[#C6EF77] dark:text-[#17282F]'
                            : 'bg-[#BBF8D6]/60 text-[#1E5A41] dark:bg-[#1E5A41]/50 dark:text-[#BBF8D6]'
                        }`}
                      >
                        {index + 1}
                      </span>
                      <span>
                        <span className="block text-sm font-bold text-[#17282F] dark:text-[#E9F6ED]">
                          {step.title}
                        </span>
                        <span className="mt-0.5 block text-xs leading-5 text-[#344C44] dark:text-[#C7DFD2]">
                          {step.description}
                        </span>
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            </Reveal>

            <Reveal delay={140} className="relative">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2 text-xs font-semibold text-[#344C44] dark:text-[#C7DFD2]">
                  <Layers3 size={15} className="text-[#1E5A41] dark:text-[#C6EF77]" />
                  Explore map layers
                </div>
                <div className="neu-inset-tray flex rounded-full p-1">
                  {journeySteps.map((step, index) => (
                    <button
                      type="button"
                      key={step.label}
                      onClick={() => {
                        setJourneyStep(index)
                        setMapTouched(true)
                      }}
                      className={`cursor-pointer rounded-full px-2.5 py-1.5 text-[10px] font-bold transition-all sm:px-3 sm:text-[11px] ${
                        journeyStep === index
                          ? 'bg-[#1E5A41] text-[#E9F6ED] shadow-sm dark:bg-[#C6EF77] dark:text-[#17282F]'
                          : 'text-[#344C44] hover:text-[#1E5A41] dark:text-[#C7DFD2] dark:hover:text-[#C6EF77]'
                      }`}
                    >
                      {step.label}
                    </button>
                  ))}
                </div>
              </div>
              <div className="map-shell relative overflow-hidden rounded-[2rem] border-[6px] border-[#FAFBFD] bg-[#BBF8D6]/40 shadow-[0_30px_80px_rgba(23,40,47,0.22)] dark:border-[#1B2F37] dark:bg-[#17282F]">
                <img
                  src="/images/chhaya-urban-heat-map.webp"
                  alt="Satellite-style map showing urban heat hotspots and green cover"
                  className={`aspect-[3/2] h-full w-full object-cover map-layer-${journeyStep}`}
                />
                <div
                  className={`pointer-events-none absolute inset-0 transition-all duration-700 ${
                    journeyStep === 0
                      ? 'bg-black/0'
                      : journeyStep === 1
                        ? 'bg-[#d95f3d]/10'
                        : journeyStep === 2
                          ? 'bg-[#1E5A41]/12'
                          : 'bg-[#17282F]/20'
                  }`}
                />

                <div className="absolute left-4 top-4 flex items-center gap-2 rounded-xl border border-[#17282F]/10 bg-[#FAFBFD]/95 px-3 py-2 text-[11px] font-bold text-[#17282F] shadow-lg backdrop-blur dark:border-[#BBF8D6]/20 dark:bg-[#17282F]/95 dark:text-[#E9F6ED] sm:left-6 sm:top-6 sm:text-xs">
                  <MapPin size={15} className="text-[#1E5A41] dark:text-[#C6EF77]" />
                  <select
                    value={selectedArea}
                    onChange={(event) => setSelectedArea(event.target.value)}
                    className="max-w-32 cursor-pointer bg-transparent outline-none sm:max-w-none"
                    aria-label="Choose sample neighborhood"
                  >
                    <option className="bg-[#FAFBFD] text-[#17282F] dark:bg-[#17282F] dark:text-[#E9F6ED]">
                      Shivaji Nagar
                    </option>
                    <option className="bg-[#FAFBFD] text-[#17282F] dark:bg-[#17282F] dark:text-[#E9F6ED]">
                      Green Park Ward
                    </option>
                    <option className="bg-[#FAFBFD] text-[#17282F] dark:bg-[#17282F] dark:text-[#E9F6ED]">
                      Central Market
                    </option>
                  </select>
                  <span className="ml-1 h-2 w-2 animate-pulse rounded-full bg-[#1E5A41] dark:bg-[#C6EF77]" />
                </div>

                <div className="absolute bottom-4 left-4 rounded-xl border border-[#17282F]/10 bg-[#FAFBFD]/95 p-3 shadow-xl backdrop-blur dark:border-[#BBF8D6]/20 dark:bg-[#17282F]/95 sm:bottom-6 sm:left-6 sm:p-4">
                  <p className="text-[9px] font-bold uppercase tracking-[0.14em] text-[#344C44] dark:text-[#BBF8D6]">
                    Step {journeyStep + 1} of 4
                  </p>
                  <p className="mt-1 text-[11px] font-bold text-[#17282F] dark:text-[#E9F6ED] sm:text-sm">
                    {journeySteps[journeyStep].title}
                  </p>
                </div>

                {journeyStep > 0 && (
                  <div className="map-insight absolute right-4 top-[30%] hidden rounded-2xl border border-[#17282F]/10 bg-[#FAFBFD]/95 p-4 shadow-xl backdrop-blur dark:border-[#BBF8D6]/20 dark:bg-[#17282F]/95 sm:block">
                    <div className="flex items-center gap-3">
                      <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#BBF8D6] text-[#1E5A41] dark:bg-[#1E5A41] dark:text-[#C6EF77]">
                        {journeyStep === 2 ? <Leaf size={18} /> : <Thermometer size={18} />}
                      </span>
                      <div>
                        <p className="text-[10px] font-semibold text-[#344C44] dark:text-[#C7DFD2]">
                          {journeyStep === 2 ? 'Canopy gap' : 'Heat exposure'}
                        </p>
                        <p className="text-lg font-extrabold tracking-tight text-[#17282F] dark:text-[#E9F6ED]">
                          {journeyStep === 2 ? '32%' : 'High'}
                        </p>
                      </div>
                    </div>
                  </div>
                )}

                {journeyStep === 3 && (
                  <>
                    <span className="map-ping absolute left-[48%] top-[45%] h-4 w-4 rounded-full border-[3px] border-[#FAFBFD] bg-[#1E5A41] shadow-lg dark:bg-[#C6EF77]" />
                    <span className="map-ping absolute left-[67%] top-[62%] h-4 w-4 rounded-full border-[3px] border-[#FAFBFD] bg-[#1E5A41] shadow-lg [animation-delay:400ms] dark:bg-[#C6EF77]" />
                    <span className="map-ping absolute left-[30%] top-[68%] h-4 w-4 rounded-full border-[3px] border-[#FAFBFD] bg-[#1E5A41] shadow-lg [animation-delay:800ms] dark:bg-[#C6EF77]" />
                  </>
                )}
              </div>

              <div className="map-float neu-card absolute -bottom-7 right-4 flex items-center gap-3 rounded-2xl p-4 sm:right-8">
                <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#BBF8D6] text-[#1E5A41] dark:bg-[#1E5A41] dark:text-[#C6EF77]">
                  {journeyStep === 0 ? <Map size={20} /> : <Trees size={20} />}
                </span>
                <div>
                  <p className="text-[10px] font-bold uppercase tracking-[0.12em] text-[#344C44] dark:text-[#9EBCB0]">
                    {journeyStep === 3 ? 'Recommended action' : 'Current insight'}
                  </p>
                  <p className="mt-0.5 text-sm font-bold text-[#17282F] dark:text-[#E9F6ED]">
                    {journeyStep === 0
                      ? 'Area ready to analyze'
                      : journeyStep === 1
                        ? '6 high-heat zones'
                        : journeyStep === 2
                          ? 'Low shade on 8 streets'
                          : 'Add 240 native trees'}
                  </p>
                </div>
              </div>
            </Reveal>
          </div>
        </section>

        <section className="border-b border-[#17282F]/10 bg-[#FAFBFD] px-5 py-20 dark:border-[#BBF8D6]/10 dark:bg-[#17282F] sm:px-8 md:py-24 lg:px-12">
          <div className="mx-auto max-w-7xl">
            <Reveal>
              <div className="grid gap-10 lg:grid-cols-[0.85fr_1.15fr] lg:items-start lg:gap-16">
                <div>
                  <div className="mb-5 flex h-12 w-12 items-center justify-center rounded-2xl bg-[#BBF8D6]/70 text-[#1E5A41] dark:bg-[#1E5A41]/60 dark:text-[#C6EF77]">
                    <BookOpen size={22} strokeWidth={1.8} />
                  </div>
                  <p className="mb-3 text-xs font-bold uppercase tracking-[0.2em] text-[#1E5A41] dark:text-[#C6EF77]">
                    No technical knowledge needed
                  </p>
                  <h2 className="font-display text-3xl font-semibold tracking-[-0.04em] text-[#17282F] dark:text-[#E9F6ED] sm:text-4xl">
                    CHHAYA in simple words
                  </h2>
                  <p className="mt-5 max-w-xl text-lg leading-8 text-[#344C44] dark:text-[#C7DFD2]">
                    CHHAYA helps you find where a city is too hot, understand why
                    it is happening, and decide where trees can make the greatest
                    difference.
                  </p>
                </div>

                <div className="grid gap-4">
                  {[
                    {
                      term: 'LST',
                      fullName: 'Land Surface Temperature',
                      explanation:
                        'Simply put: how hot roads, rooftops, parks, and other surfaces are.',
                      icon: Thermometer,
                    },
                    {
                      term: 'NDVI',
                      fullName: 'Vegetation Health',
                      explanation:
                        'A simple measure showing where healthy trees and plants are present—or missing.',
                      icon: Leaf,
                    },
                    {
                      term: 'Urban Heat Island',
                      fullName: 'A hotter part of the city',
                      explanation:
                        'A built-up area that stays warmer because it has more concrete and less shade.',
                      icon: Building2,
                    },
                  ].map(({ term, fullName, explanation, icon: Icon }) => (
                    <div
                      key={term}
                      className="neu-card group grid gap-4 rounded-2xl p-5 transition-all duration-300 hover:-translate-y-0.5 sm:grid-cols-[3rem_1fr] sm:items-start sm:p-6"
                    >
                      <span className="flex h-12 w-12 items-center justify-center rounded-xl bg-[#BBF8D6]/70 text-[#1E5A41] dark:bg-[#1E5A41]/60 dark:text-[#C6EF77]">
                        <Icon size={21} strokeWidth={1.8} />
                      </span>
                      <div>
                        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                          <h3 className="font-display text-lg font-bold text-[#1E5A41] dark:text-[#C6EF77]">
                            {term}
                          </h3>
                          <span className="text-sm font-semibold text-[#17282F] dark:text-[#E9F6ED]">
                            {fullName}
                          </span>
                          <InfoTip text={explanation} />
                        </div>
                        <p className="mt-2 text-sm leading-6 text-[#344C44] dark:text-[#C7DFD2]">
                          {explanation}
                        </p>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </Reveal>
          </div>
        </section>

        <section
          id="about"
          className="scroll-mt-16 bg-[#F2F6F9] px-5 py-20 dark:bg-[#132228] sm:px-8 md:py-28 lg:px-12"
        >
          <div className="mx-auto max-w-7xl">
            <SectionHeading
              eyebrow="Understand the city"
              title={
                <>
                  What is{' '}
                  <span className="text-[#1E5A41] dark:text-[#C6EF77]">CHHAYA?</span>
                </>
              }
              description="A climate-tech decision platform that brings environmental intelligence into everyday urban planning."
            />
            <div className="grid gap-6 md:grid-cols-3">
              {primaryFeatures.map(({ icon, title, description }) => (
                <article
                  key={title}
                  className="neu-card rounded-3xl p-7 transition-all duration-300 hover:-translate-y-1 md:p-8"
                >
                  <IconBadge icon={icon} />
                  <h3 className="mt-7 font-display text-xl font-semibold tracking-[-0.02em] text-[#17282F] dark:text-[#E9F6ED]">
                    {title}
                  </h3>
                  <p className="mt-3 text-sm leading-6 text-[#344C44] dark:text-[#C7DFD2]">
                    {description}
                  </p>
                </article>
              ))}
            </div>
          </div>
        </section>

        <section
          id="process"
          className="scroll-mt-16 bg-[#FAFBFD] px-5 py-20 dark:bg-[#17282F] sm:px-8 md:py-28 lg:px-12"
        >
          <div className="mx-auto max-w-7xl">
            <SectionHeading
              eyebrow="From data to action"
              title="How It Works"
              description="A clear pathway from complex environmental signals to confident, measurable intervention."
            />
            <div className="relative grid gap-10 sm:grid-cols-2 lg:grid-cols-4">
              <div className="absolute left-[12.5%] right-[12.5%] top-7 hidden h-px bg-[#1E5A41]/25 dark:bg-[#BBF8D6]/20 lg:block" />
              {steps.map((step, index) => (
                <article key={step.title} className="relative text-center">
                  <div className="relative mx-auto flex h-14 w-14 items-center justify-center rounded-full border-4 border-[#FAFBFD] bg-[#1E5A41] font-display text-lg font-bold text-[#E9F6ED] shadow-[6px_6px_14px_rgba(23,40,47,0.22),-5px_-5px_12px_rgba(255,255,255,0.95)] dark:border-[#17282F] dark:bg-[#C6EF77] dark:text-[#17282F] dark:shadow-[6px_6px_14px_#0c161a,-4px_-4px_12px_#223b45]">
                    {index + 1}
                  </div>
                  <h3 className="mt-6 font-display text-lg font-semibold text-[#17282F] dark:text-[#E9F6ED]">
                    {step.title}
                  </h3>
                  <p className="mx-auto mt-2 max-w-[16rem] text-sm leading-6 text-[#344C44] dark:text-[#C7DFD2]">
                    {step.description}
                  </p>
                </article>
              ))}
            </div>
          </div>
        </section>

        <section
          id="features"
          className="scroll-mt-16 bg-[#F2F6F9] px-5 py-20 dark:bg-[#132228] sm:px-8 md:py-28 lg:px-12"
        >
          <div className="mx-auto max-w-7xl">
            <SectionHeading
              eyebrow="Decision support tools"
              title="Platform Features"
              description="Everything teams need to assess climate risk, plan greener neighborhoods, and track what changes."
            />
            <div className="grid gap-6 md:grid-cols-2">
              {platformFeatures.map(({ icon, title, description }) => (
                <article
                  key={title}
                  className="neu-card group flex gap-5 rounded-3xl p-6 transition-all duration-300 hover:-translate-y-0.5 sm:p-7"
                >
                  <IconBadge icon={icon} size="small" />
                  <div>
                    <h3 className="font-display text-lg font-semibold tracking-[-0.02em] text-[#17282F] transition-colors group-hover:text-[#1E5A41] dark:text-[#E9F6ED] dark:group-hover:text-[#C6EF77]">
                      {title}
                    </h3>
                    <p className="mt-2 text-sm leading-6 text-[#344C44] dark:text-[#C7DFD2]">
                      {description}
                    </p>
                  </div>
                </article>
              ))}
            </div>
          </div>
        </section>

        <section
          id="use-cases"
          className="scroll-mt-16 bg-[#FAFBFD] px-5 py-20 dark:bg-[#17282F] sm:px-8 md:py-28 lg:px-12"
        >
          <div className="mx-auto max-w-7xl">
            <Reveal>
              <SectionHeading
                eyebrow="Designed for real places"
                title="What Can You Do With CHHAYA?"
                description="Start with a familiar challenge and see how climate data becomes a clear, practical response."
              />
            </Reveal>
            <div className="grid gap-6 lg:grid-cols-3">
              {useCases.map(({ icon: Icon, tag, title, description, result }, index) => (
                <Reveal key={title} delay={index * 90}>
                  <article className="neu-card group flex h-full flex-col overflow-hidden rounded-3xl transition-all duration-300 hover:-translate-y-1">
                    <div className="relative flex h-40 items-center justify-center overflow-hidden bg-[#EBF2F6] dark:bg-[#122026]">
                      <div className="use-case-orbit absolute h-28 w-28 rounded-full border border-[#1E5A41]/20 dark:border-[#BBF8D6]/20" />
                      <div className="use-case-orbit-reverse absolute h-20 w-20 rounded-full border border-[#1E5A41]/25 dark:border-[#C6EF77]/25" />
                      <span className="relative flex h-16 w-16 items-center justify-center rounded-2xl bg-[#1E5A41] text-[#E9F6ED] shadow-xl transition-transform duration-500 group-hover:scale-105 dark:bg-[#C6EF77] dark:text-[#17282F]">
                        <Icon size={28} strokeWidth={1.6} />
                      </span>
                      <span className="absolute left-5 top-5 rounded-full bg-[#C6EF77] px-3 py-1 text-[10px] font-bold uppercase tracking-[0.12em] text-[#17282F] shadow-sm dark:bg-[#17282F] dark:text-[#C6EF77]">
                        {tag}
                      </span>
                    </div>
                    <div className="flex flex-1 flex-col p-6">
                      <h3 className="font-display text-xl font-semibold tracking-[-0.02em] text-[#17282F] dark:text-[#E9F6ED]">
                        {title}
                      </h3>
                      <p className="mt-3 text-sm leading-6 text-[#344C44] dark:text-[#C7DFD2]">
                        {description}
                      </p>
                      <div className="mt-6 flex items-center gap-2 border-t border-[#17282F]/10 pt-5 text-xs font-bold text-[#1E5A41] dark:border-[#BBF8D6]/12 dark:text-[#C6EF77]">
                        <CheckCircle2 size={16} />
                        {result}
                      </div>
                    </div>
                  </article>
                </Reveal>
              ))}
            </div>
          </div>
        </section>

        <section
          id="audience"
          className="scroll-mt-16 bg-[#F2F6F9] px-5 py-20 dark:bg-[#132228] sm:px-8 md:py-28 lg:px-12"
        >
          <div className="mx-auto max-w-7xl">
            <SectionHeading
              eyebrow="Built for collaboration"
              title="Who Can Use CHHAYA?"
              description="Shared intelligence for every organization shaping a healthier and more equitable urban future."
            />
            <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
              {audiences.map(({ icon: Icon, label }) => (
                <div
                  key={label}
                  className="neu-card flex items-center gap-4 rounded-2xl p-5 transition-all hover:-translate-y-0.5"
                >
                  <span className="relative flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[#BBF8D6]/70 text-[#1E5A41] dark:bg-[#1E5A41]/60 dark:text-[#C6EF77]">
                    <Icon size={19} strokeWidth={1.8} />
                    <CheckCircle2
                      size={13}
                      className="absolute -bottom-0.5 -right-0.5 rounded-full bg-[#FAFBFD] text-[#1E5A41] dark:bg-[#17282F] dark:text-[#C6EF77]"
                    />
                  </span>
                  <span className="text-sm font-semibold text-[#17282F] dark:text-[#E9F6ED]">
                    {label}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </section>

        <section
          id="report"
          className="scroll-mt-16 overflow-hidden bg-[#FAFBFD] px-5 py-20 dark:bg-[#17282F] sm:px-8 md:py-28 lg:px-12"
        >
          <div className="mx-auto grid max-w-7xl items-center gap-12 lg:grid-cols-[0.9fr_1.1fr] lg:gap-16">
            <Reveal>
              <p className="mb-3 text-xs font-bold uppercase tracking-[0.2em] text-[#1E5A41] dark:text-[#C6EF77]">
                See the final output
              </p>
              <h2 className="font-display text-3xl font-semibold tracking-[-0.04em] text-[#17282F] dark:text-[#E9F6ED] sm:text-4xl">
                A report your whole team can understand
              </h2>
              <p className="mt-5 max-w-xl text-base leading-7 text-[#344C44] dark:text-[#C7DFD2]">
                Each analysis summarizes the problem, priority locations, recommended
                trees, estimated budget, and potential impact in one decision-ready view.
              </p>
              <button
                type="button"
                onClick={() => setReportOpen(true)}
                className="neu-btn-primary group mt-8 inline-flex cursor-pointer items-center gap-2 rounded-full px-6 py-3.5 text-sm font-bold"
              >
                <FileText size={17} />
                View Sample Report
                <ArrowRight
                  size={16}
                  className="transition-transform group-hover:translate-x-1"
                />
              </button>
              <p className="mt-3 text-xs text-[#4B655C] dark:text-[#9EBCB0]">
                Sample analysis for demonstration purposes.
              </p>
            </Reveal>

            <Reveal delay={120}>
              <button
                type="button"
                onClick={() => setReportOpen(true)}
                className="report-preview neu-card group relative block w-full cursor-pointer overflow-hidden rounded-[2rem] p-6 text-left transition-all hover:-translate-y-1 sm:p-8"
                aria-label="Open sample analysis report"
              >
                <div className="flex items-start justify-between border-b border-[#17282F]/10 pb-6 dark:border-[#BBF8D6]/12">
                  <div>
                    <Brand />
                    <p className="mt-2 text-[10px] font-bold uppercase tracking-[0.16em] text-[#344C44] dark:text-[#9EBCB0]">
                      Urban Climate Analysis
                    </p>
                  </div>
                  <span className="rounded-full bg-[#C6EF77] px-3 py-1 text-[10px] font-bold text-[#17282F] dark:bg-[#1E5A41] dark:text-[#C6EF77]">
                    Sample report
                  </span>
                </div>
                <div className="py-6">
                  <p className="text-xs font-semibold text-[#344C44] dark:text-[#9EBCB0]">
                    Selected area
                  </p>
                  <h3 className="mt-1 font-display text-2xl font-bold tracking-tight text-[#17282F] dark:text-[#E9F6ED]">
                    Shivaji Nagar
                  </h3>
                  <div className="mt-6 grid grid-cols-3 gap-3">
                    {[
                      ['42.8°C', 'Peak surface heat'],
                      ['32%', 'Canopy gap'],
                      ['240', 'Trees proposed'],
                    ].map(([value, label]) => (
                      <div
                        key={label}
                        className="rounded-2xl bg-[#F2F6F9] p-3 dark:bg-[#132228] sm:p-4"
                      >
                        <p className="font-display text-lg font-extrabold text-[#1E5A41] dark:text-[#C6EF77] sm:text-xl">
                          {value}
                        </p>
                        <p className="mt-1 text-[9px] leading-4 text-[#344C44] dark:text-[#C7DFD2] sm:text-[10px]">
                          {label}
                        </p>
                      </div>
                    ))}
                  </div>
                </div>
                <div className="flex items-center justify-between border-t border-[#17282F]/10 pt-5 text-xs font-bold text-[#1E5A41] dark:border-[#BBF8D6]/12 dark:text-[#C6EF77]">
                  Open the full report
                  <ArrowRight
                    size={17}
                    className="transition-transform group-hover:translate-x-1"
                  />
                </div>
              </button>
            </Reveal>
          </div>
        </section>

        <section
          id="cta"
          className="scroll-mt-16 bg-[#1E5A41] px-5 py-20 sm:px-8 md:py-24"
        >
          <div className="mx-auto max-w-3xl text-center">
            <p className="mb-4 text-xs font-bold uppercase tracking-[0.2em] text-[#BBF8D6]">
              Start planning with clarity
            </p>
            <h2 className="font-display text-3xl font-semibold tracking-[-0.04em] text-[#E9F6ED] sm:text-4xl md:text-5xl">
              Ready to Create Cooler, Greener Cities?
            </h2>
            <p className="mx-auto mt-5 max-w-xl text-base leading-7 text-[#E9F6ED]/85">
              Turn your city&apos;s environmental data into informed action and
              lasting impact.
            </p>
            <button
              type="button"
              onClick={() => setReportOpen(true)}
              className="neu-btn-on-forest group mt-8 inline-flex cursor-pointer items-center gap-2 rounded-full px-7 py-3.5 text-sm font-bold"
            >
              View Sample Analysis
              <ArrowRight
                size={17}
                className="transition-transform group-hover:translate-x-1"
              />
            </button>
          </div>
        </section>
      </main>

      <footer className="border-t border-[#17282F]/10 bg-[#FAFCFE] px-5 pb-28 pt-12 text-[#17282F] transition-colors duration-300 dark:border-[#BBF8D6]/10 dark:bg-[#101D22] dark:text-[#E9F6ED] sm:px-8 md:pb-12 lg:px-12">
        <div className="mx-auto flex max-w-7xl flex-col items-start justify-between gap-8 border-b border-[#17282F]/10 pb-10 dark:border-[#BBF8D6]/12 sm:flex-row sm:items-end">
          <div>
            <div className="text-4xl leading-none">
              <Brand footer />
            </div>
            <p className="mt-4 text-sm text-[#344C44] dark:text-[#C7DFD2]">
              Climate &amp; Habitat Health Analytics
            </p>
          </div>
          <a
            href="#top"
            className="inline-flex items-center gap-2 rounded-full border border-white/80 bg-[#FAFCFE] px-4 py-2 text-xs font-semibold uppercase tracking-[0.12em] text-[#17282F] shadow-[4px_4px_10px_rgba(23,40,47,0.12),-4px_-4px_10px_#FFFFFF] transition-all hover:-translate-y-0.5 hover:text-[#1E5A41] active:translate-y-0 active:shadow-[inset_3px_3px_7px_rgba(23,40,47,0.14),inset_-3px_-3px_7px_#FFFFFF] dark:border-[#BBF8D6]/20 dark:bg-[#17282F] dark:text-[#E9F6ED] dark:shadow-[4px_4px_10px_#081014,-3px_-3px_8px_#1e343d] dark:hover:text-[#C6EF77]"
          >
            Back to top
            <ChevronDown size={15} className="rotate-180" />
          </a>
        </div>
        <div className="mx-auto max-w-7xl pt-7">
          <p className="text-xs text-[#4B655C] dark:text-[#9EBCB0]">
            © 2026 CHHAYA. Built for sustainable urban future.
          </p>
        </div>
      </footer>

      {reportOpen && (
        <div
          className="fixed inset-0 z-[80] flex items-end justify-center bg-[#0b1519]/75 p-0 backdrop-blur-sm sm:items-center sm:p-6"
          role="presentation"
          onMouseDown={(event) => {
            if (event.currentTarget === event.target) setReportOpen(false)
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="sample-report-title"
            className="report-modal max-h-[92svh] w-full max-w-4xl overflow-y-auto rounded-t-[2rem] border border-[#17282F]/15 bg-[#FAFBFD] shadow-2xl dark:border-[#BBF8D6]/15 dark:bg-[#17282F] sm:rounded-[2rem]"
          >
            <div className="sticky top-0 z-10 flex items-center justify-between border-b border-[#17282F]/10 bg-[#FAFBFD]/95 px-5 py-4 backdrop-blur dark:border-[#BBF8D6]/12 dark:bg-[#17282F]/95 sm:px-7">
              <div className="flex items-center gap-3">
                <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#BBF8D6] text-[#1E5A41] dark:bg-[#1E5A41] dark:text-[#C6EF77]">
                  <FileText size={19} />
                </span>
                <div>
                  <p className="text-sm font-bold text-[#17282F] dark:text-[#E9F6ED]">
                    Sample Analysis Report
                  </p>
                  <p className="text-[10px] text-[#344C44] dark:text-[#9EBCB0]">
                    Demonstration data
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setReportOpen(false)}
                className="neu-icon-btn flex h-10 w-10 cursor-pointer items-center justify-center rounded-full"
                aria-label="Close sample report"
              >
                <X size={19} />
              </button>
            </div>

            <div className="p-4 sm:p-7">
              <div className="overflow-hidden rounded-3xl border border-[#17282F]/10 bg-[#FFFFFF] shadow-lg dark:border-[#BBF8D6]/12 dark:bg-[#1B2F37]">
                <div className="flex flex-col gap-6 bg-[#1E5A41] p-6 text-[#E9F6ED] sm:flex-row sm:items-end sm:justify-between sm:p-8">
                  <div>
                    <p className="text-xs font-bold uppercase tracking-[0.16em] text-[#BBF8D6]">
                      Urban Climate Analysis
                    </p>
                    <h2
                      id="sample-report-title"
                      className="mt-2 font-display text-3xl font-semibold tracking-tight text-[#E9F6ED]"
                    >
                      {selectedArea}
                    </h2>
                    <p className="mt-2 text-sm text-[#E9F6ED]/80">
                      Sample neighborhood assessment · March 2026
                    </p>
                  </div>
                  <div className="rounded-2xl bg-[#17282F]/45 px-4 py-3 ring-1 ring-[#BBF8D6]/25">
                    <p className="text-[10px] font-bold uppercase tracking-[0.12em] text-[#BBF8D6]">
                      Overall priority
                    </p>
                    <p className="mt-1 text-xl font-extrabold text-[#C6EF77]">High</p>
                  </div>
                </div>

                <div className="grid gap-4 border-b border-[#17282F]/10 p-6 dark:border-[#BBF8D6]/12 sm:grid-cols-2 lg:grid-cols-4 sm:p-8">
                  {[
                    ['42.8°C', 'Peak surface heat', 'Hotter than nearby wards'],
                    ['32%', 'Canopy gap', 'Low shade on 8 streets'],
                    ['240', 'Trees proposed', '12 suitable native species'],
                    ['2.4°C', 'Cooling potential', 'Estimated local benefit'],
                  ].map(([value, label, detail]) => (
                    <div
                      key={label}
                      className="rounded-2xl bg-[#FAFBFD] p-4 dark:bg-[#17282F]"
                    >
                      <p className="font-display text-2xl font-extrabold text-[#1E5A41] dark:text-[#C6EF77]">
                        {value}
                      </p>
                      <p className="mt-1 text-xs font-bold text-[#17282F] dark:text-[#E9F6ED]">
                        {label}
                      </p>
                      <p className="mt-2 text-[10px] leading-4 text-[#344C44] dark:text-[#9EBCB0]">
                        {detail}
                      </p>
                    </div>
                  ))}
                </div>

                <div className="grid gap-8 p-6 sm:p-8 lg:grid-cols-[1.2fr_0.8fr]">
                  <div>
                    <h3 className="font-display text-lg font-bold text-[#17282F] dark:text-[#E9F6ED]">
                      Recommended actions
                    </h3>
                    <div className="mt-4 space-y-3">
                      {[
                        'Prioritize shaded walking routes around schools and transit stops.',
                        'Plant native, broad-canopy species along the eight lowest-shade streets.',
                        'Begin with three high-impact zones during the next planting season.',
                      ].map((action, index) => (
                        <div
                          key={action}
                          className="flex gap-3 rounded-2xl border border-[#17282F]/10 bg-[#FAFBFD]/60 p-4 dark:border-[#BBF8D6]/12 dark:bg-[#17282F]/70"
                        >
                          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[#1E5A41] text-[11px] font-bold text-[#E9F6ED] dark:bg-[#C6EF77] dark:text-[#17282F]">
                            {index + 1}
                          </span>
                          <p className="text-xs leading-5 text-[#344C44] dark:text-[#C7DFD2]">
                            {action}
                          </p>
                        </div>
                      ))}
                    </div>
                  </div>
                  <div className="rounded-2xl bg-[#F2F6F9] p-5 dark:bg-[#132228]">
                    <h3 className="text-sm font-bold text-[#17282F] dark:text-[#E9F6ED]">
                      Suggested species mix
                    </h3>
                    <div className="mt-4 space-y-3">
                      {[
                        ['Neem', '35%'],
                        ['Jamun', '25%'],
                        ['Arjun', '20%'],
                        ['Other native species', '20%'],
                      ].map(([species, value]) => (
                        <div key={species}>
                          <div className="flex justify-between text-[11px] font-semibold text-[#344C44] dark:text-[#C7DFD2]">
                            <span>{species}</span>
                            <span>{value}</span>
                          </div>
                          <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-[#FAFBFD] dark:bg-[#17282F]">
                            <div
                              className="h-full rounded-full bg-[#1E5A41] dark:bg-[#C6EF77]"
                              style={{ width: value }}
                            />
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              </div>

              <div className="mt-5 flex flex-col items-center justify-between gap-3 sm:flex-row">
                <p className="text-[10px] leading-4 text-[#344C44] dark:text-[#9EBCB0]">
                  Illustrative results only. Field validation is required before implementation.
                </p>
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="neu-btn-primary inline-flex w-full cursor-pointer items-center justify-center gap-2 rounded-full px-5 py-3 text-xs font-bold sm:w-auto"
                >
                  <Download size={15} />
                  Print or Save as PDF
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
