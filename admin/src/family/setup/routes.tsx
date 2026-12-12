import { lazy, type ComponentType, type ReactElement } from 'react'
import type { RouteObject } from 'react-router-dom'
import type { SkeletonVariant } from '../../components/primitives/Skeleton'

const FamilySetupPage = lazy(() => import('./index').then((m) => ({ default: m.FamilySetupPage })))
// The same page, for one step's address: the root forwards, a step shows itself.
const FamilySetupStepPage = lazy(() => import('./index').then((m) => ({ default: m.FamilySetupStepPage })))

/**
 * Family Setup's routes, composed by `family/shell/routes.tsx`. Every
 * path here needs a row in `surfaces.ts` beside it, and every page is
 * declared with `lazy()` above and mounted through `lazyElement`. The root
 * forwards to the person's next step; each step is its own address.
 */
export const createFamilySetupRoutes = (
  lazyElement: (component: ComponentType, variant: SkeletonVariant) => ReactElement,
): RouteObject[] => [
  { path: '/family/setup', element: lazyElement(FamilySetupPage, 'detail') },
  { path: '/family/setup/:step', element: lazyElement(FamilySetupStepPage, 'detail') },
]
