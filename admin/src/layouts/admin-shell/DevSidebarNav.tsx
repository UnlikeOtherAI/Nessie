import { lazy, Suspense } from 'react'
import { Skeleton } from '../../components/primitives/Skeleton'

const DevSidebarContent = lazy(() => import('./DevSidebarContent')
  .then(module => ({ default: module.DevSidebarContent })))

// Session catalogs and retained-import tools belong to Dev, not every screen's startup.
export const DevSidebarNav = ({ pathname }: { pathname: string }) => (
  <Suspense fallback={<Skeleton variant="list" count={9} />}>
    <DevSidebarContent pathname={pathname} />
  </Suspense>
)
