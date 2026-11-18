import { lazy, type ComponentType, type ReactElement } from 'react'
import type { RouteObject } from 'react-router-dom'
import type { SkeletonVariant } from '../../components/primitives/Skeleton'

const FamilySetupPage = lazy(() => import('./index').then((m) => ({ default: m.FamilySetupPage })))

/**
 * Family Setup's routes, composed by `family/shell/routes.tsx`. Every
 * path here needs a row in `surfaces.ts` beside it, and every page is
 * declared with `lazy()` above and mounted through `lazyElement`.
 */
export const createFamilySetupRoutes = (
  lazyElement: (component: ComponentType, variant: SkeletonVariant) => ReactElement,
): RouteObject[] => [
  { path: '/family/setup', element: lazyElement(FamilySetupPage, 'detail') },
]
