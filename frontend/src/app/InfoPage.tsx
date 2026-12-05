import { useEffect, useState } from 'react'
import { Link, useLocation } from 'react-router'
import { FloatingAppNav } from '../components/FloatingAppNav'

const PAGE_COPY: Record<string, { title: string; subtitle: string; body: string }> = {
  '/priority-zones': {
    title: 'Priority Planting Zones',
    subtitle: 'Ranked wards & localities where tree cover delivers the highest cooling impact.',
    body: 'Priority scores combine Land Surface Temperature (40%), Vegetation Deficit (30%), Population Density (20%), and Vulnerable Sites (10%).',
  },
  '/compare': {
    title: 'Compare Cities & Seasons',
    subtitle: 'Side-by-side comparison of urban heat island intensity and canopy cover.',
    body: 'Use the Explore Your City map to switch between Summer, Monsoon, and Winter or draw custom polygons to compare two areas.',
  },
  '/method': {
    title: 'Method & Data Sources',
    subtitle: 'Surface temperature at satellite overpass (~10:30 local time), anomaly compositing, and transparent scoring.',
    body: [
      'Satellites & Formulas: Sentinel-2 SR Harmonized (10 m) NDVI = (B8 - B4) / (B8 + B4), cloud-masked via S2_CLOUD_PROBABILITY (<40%) and SCL classes 3,8,9,10,11. Landsat 8 & 9 C2 L2 (30 m) ST_B10 converted via Kelvin = ST_B10 * 0.00341802 + 149.0, then °C = K - 273.15, masked with QA_PIXEL (cloud/shadow/cirrus/snow) & QA_RADSAT (saturation). Note: LST is surface temperature at satellite overpass (~10:30 local time), not daily air temperature.',
      'NASA GIBS Daily Context: Optional regional context layers (250 m–1 km, not for neighbourhood hotspots) use NASA Global Imagery Browse Services (GIBS) WMTS (EPSG:3857). We acknowledge the use of imagery provided by services from NASA\'s Global Imagery Browse Services (GIBS), part of NASA\'s Earth Science Data and Information System (ESDIS).',
      'Anomaly Compositing & Hotspots: Per-scene mean LST over the circle + 2× ring is subtracted before taking the median of anomalies, then added back to the median scene level to remove date bias. Hotspots require LST >= local mean + 1 SD AND NDVI < local median (water >50% & mangrove/wetland cells excluded).',
      'Correlation & Confidence: Unit-level & 2,000-pixel stratified random sample Pearson r and R². High confidence requires >=3 clean observations on >=70% of pixels (obs3_fraction >= 0.70); Medium >=1 clean obs or >30% cloud-free; Estimated otherwise.',
      'Priority Scoring & Limitations: Priority = 100 * (0.40*heat_anomaly + 0.30*(1 - NDVI) + 0.20*WorldPop_density + 0.10*OSM_vulnerable_sites), min-max normalized locally. Plantable mask uses ESA WorldCover bare/grassland + NDVI < 0.30, excluding built-up/water/wetland/trees; building footprints checked via Google Open Buildings (mask confidence lowered if unavailable). Expected cooling is an empirical estimate only when pixel R² >= 0.10.',
    ].join('\n\n'),
  },
}

export function InfoPage() {
  const { pathname } = useLocation()
  const info = PAGE_COPY[pathname] ?? PAGE_COPY['/method']

  const [isDark, setIsDark] = useState<boolean>(() => {
    if (typeof document === 'undefined') return false
    try {
      const saved = window.localStorage.getItem('chhaya-theme')
      if (saved === 'dark' || saved === 'light') return saved === 'dark'
    } catch {}
    return document.documentElement.classList.contains('dark')
  })

  useEffect(() => {
    document.documentElement.classList.remove('theme-dark')
    document.documentElement.classList.toggle('dark', isDark)
    try {
      window.localStorage.setItem('chhaya-theme', isDark ? 'dark' : 'light')
    } catch {}
  }, [isDark])

  return (
    <div className="chhaya-app-bg min-h-screen pb-28 text-[var(--ink)] md:pb-12">
      <FloatingAppNav
        isDark={isDark}
        onToggleTheme={() => setIsDark((v) => !v)}
        mobileTitle="Method"
        rightSlot={
          <Link
            to="/explore"
            className="neo-btn hidden items-center rounded-[11px] px-3.5 py-1.5 text-[12px] font-semibold text-[var(--ink)] sm:inline-flex"
          >
            Open Map
          </Link>
        }
      />

      <main className="mx-auto max-w-3xl px-4 py-8 sm:px-6 sm:py-12">
        <p className="text-[12px] font-semibold uppercase tracking-[0.12em] text-[#1e5a41] dark:text-[#c6ef77]">
          CHHAYA PLATFORM
        </p>
        <h1 className="font-fraunces mt-2 text-[36px] font-semibold leading-tight">
          {info.title}
        </h1>
        <p className="mt-3 text-[17px] text-[var(--text-secondary)]">{info.subtitle}</p>
        <div className="glass-panel mt-8 whitespace-pre-line p-6 text-[15px] leading-relaxed text-[var(--text-secondary)]">
          {info.body}
        </div>
      </main>
    </div>
  )
}
