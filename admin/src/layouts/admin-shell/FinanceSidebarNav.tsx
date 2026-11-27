import { lazy, Suspense } from 'react'
import { Skeleton } from '../../components/primitives/Skeleton'

const FinanceSidebarContent = lazy(() => import('./FinanceSidebarContent')
  .then(module => ({ default: module.FinanceSidebarContent })))

// Scenario maps and mock state belong to Finance, not the initial shell bundle.
export const FinanceSidebarNav = ({ preview }: { preview?: boolean }) => (
  <Suspense fallback={<Skeleton variant="list" count={9} />}>
    <FinanceSidebarContent preview={preview} />
  </Suspense>
)
