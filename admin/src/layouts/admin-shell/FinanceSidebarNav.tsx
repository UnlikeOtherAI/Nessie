import { lazy, Suspense } from 'react'
import { Skeleton } from '../../components/primitives/Skeleton'

const FinanceSidebarContent = lazy(() => import('./FinanceSidebarContent')
  .then(module => ({ default: module.FinanceSidebarContent })))

// Finance navigation facades load lazily with the Finance section, not the initial shell bundle.
export const FinanceSidebarNav = () => (
  <Suspense fallback={<Skeleton variant="list" count={9} />}>
    <FinanceSidebarContent />
  </Suspense>
)
