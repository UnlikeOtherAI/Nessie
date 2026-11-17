import { lazy, type ComponentType, type ReactElement } from 'react'
import type { RouteObject } from 'react-router-dom'
import type { SkeletonVariant } from '../../components/primitives/Skeleton'

const FamilyParentsPage = lazy(() => import('./index').then((m) => ({ default: m.FamilyParentsPage })))

/**
 * Family Parents's routes, composed by `family/shell/routes.tsx`. Every
 * path here needs a row in `surfaces.ts` beside it, and every page is
 * declared with `lazy()` above and mounted through `lazyElement`.
 */
export const createFamilyParentsRoutes = (
  lazyElement: (component: ComponentType, variant: SkeletonVariant) => ReactElement,
): RouteObject[] => [
  { path: '/family/parents', element: lazyElement(FamilyParentsPage, 'detail') },
]
