import { Suspense, lazy, type ComponentProps } from 'react'
import type { DashboardCanvas } from './DashboardCanvas'
import { SkeletonBlock } from '../../primitives/Skeleton'

const Canvas = lazy(() => import('./DashboardCanvas').then((module) => ({ default: module.DashboardCanvas })))

/** Preview and workspace keep the same canvas without loading it for plain chat. */
export const LazyDashboardCanvas = (props: ComponentProps<typeof DashboardCanvas>) => (
  <Suspense fallback={<SkeletonBlock className="h-64 w-full rounded-lg" />}>
    <Canvas {...props} />
  </Suspense>
)
