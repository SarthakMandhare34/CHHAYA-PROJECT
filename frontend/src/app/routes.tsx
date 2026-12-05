import { lazy, Suspense, type ReactNode } from 'react'
import { createBrowserRouter, Link } from 'react-router'

const Home = lazy(() => import('./Home').then((m) => ({ default: m.Home })))
const Explore = lazy(() => import('./Explore').then((m) => ({ default: m.Explore })))
const InfoPage = lazy(() => import('./InfoPage').then((m) => ({ default: m.InfoPage })))
const PriorityZones = lazy(() => import('./PriorityZones').then((m) => ({ default: m.PriorityZones })))
const Organization = lazy(() => import('./Organization').then((m) => ({ default: m.Organization })))
const Compare = lazy(() => import('./Compare').then((m) => ({ default: m.Compare })))

function RouteFallback() {
  return (
    <div className="chhaya-app-bg flex min-h-screen items-center justify-center px-6 text-[var(--ink)]">
      <div className="glass-panel flex flex-col items-center gap-3 px-6 py-5">
        <div className="inset-field h-2 w-40 overflow-hidden rounded-full p-0.5">
          <div className="chhaya-sweep-bar h-full w-16 rounded-full bg-[var(--accent)]" />
        </div>
        <span className="text-xs font-medium text-[var(--ink-2)]">Loading CHHAYA workspace...</span>
      </div>
    </div>
  )
}

function withSuspense(node: ReactNode) {
  return <Suspense fallback={<RouteFallback />}>{node}</Suspense>
}

function NotFound() {
  return (
    <div className="chhaya-app-bg flex min-h-screen flex-col items-center justify-center px-6 text-center text-[var(--ink)]">
      <div className="glass-panel max-w-md p-8">
        <h1 className="font-fraunces text-5xl font-semibold">404</h1>
        <p className="font-ibm mt-3 text-base text-[var(--ink-2)]">
          The page you are looking for does not exist.
        </p>
        <Link
          to="/"
          className="neo-btn-accent font-ibm mt-6 inline-flex min-h-[44px] items-center rounded-[14px] px-5 py-2.5 text-sm font-semibold"
        >
          Back to Overview
        </Link>
      </div>
    </div>
  )
}

export const router = createBrowserRouter([
  {
    path: '/',
    element: withSuspense(<Home />),
  },
  {
    path: '/explore',
    element: withSuspense(<Explore />),
  },
  {
    path: '/priority-zones',
    element: withSuspense(<PriorityZones />),
  },
  {
    path: '/plantation-zone',
    element: withSuspense(<PriorityZones />),
  },
  {
    path: '/organization',
    element: withSuspense(<Organization />),
  },
  {
    path: '/compare',
    element: withSuspense(<Compare />),
  },
  {
    path: '/method',
    element: withSuspense(<InfoPage />),
  },
  {
    path: '*',
    Component: NotFound,
  },
])
