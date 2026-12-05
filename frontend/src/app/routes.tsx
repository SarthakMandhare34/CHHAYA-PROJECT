import { createBrowserRouter, Link } from 'react-router'
import { Home } from './Home'
import { Explore } from './Explore'
import { InfoPage } from './InfoPage'
import { PriorityZones } from './PriorityZones'
import { Compare } from './Compare'

function NotFound() {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-[var(--bg)] px-6 text-center text-[var(--ink)]">
      <h1 className="font-fraunces text-5xl font-semibold">404</h1>
      <p className="font-ibm mt-3 text-base text-[var(--ink-2)]">
        The page you are looking for does not exist.
      </p>
      <Link
        to="/"
        className="neo-btn font-ibm mt-6 inline-flex min-h-[44px] items-center rounded-[14px] bg-[var(--accent)] px-5 py-2.5 text-sm font-medium text-[var(--on-accent)]"
      >
        Back to Home
      </Link>
    </div>
  )
}

export const router = createBrowserRouter([
  {
    path: '/',
    Component: Home,
  },
  {
    path: '/explore',
    Component: Explore,
  },
  {
    path: '/priority-zones',
    Component: PriorityZones,
  },
  {
    path: '/compare',
    Component: Compare,
  },
  {
    path: '/method',
    Component: InfoPage,
  },
  {
    path: '*',
    Component: NotFound,
  },
])
