import { lazy, type ComponentType, type ReactElement } from 'react'
import type { RouteObject } from 'react-router-dom'
import type { SkeletonVariant } from '../../components/primitives/Skeleton'

const FamilyHelpPage = lazy(() => import('./index').then((m) => ({ default: m.FamilyHelpPage })))

/**
 * Family Help's routes, composed by `family/shell/routes.tsx`. Every
 * path here needs a row in `surfaces.ts` beside it, and every page is
 * declared with `lazy()` above and mounted through `lazyElement`.
 */
export const createFamilyHelpRoutes = (
  lazyElement: (component: ComponentType, variant: SkeletonVariant) => ReactElement,
): RouteObject[] => [
  { path: '/family/help', element: lazyElement(FamilyHelpPage, 'detail') },
]
