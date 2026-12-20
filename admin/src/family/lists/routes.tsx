import { lazy, type ComponentType, type ReactElement } from 'react'
import type { RouteObject } from 'react-router-dom'
import type { SkeletonVariant } from '../../components/primitives/Skeleton'

const FamilyListsPage = lazy(() => import('./index').then((m) => ({ default: m.FamilyListsPage })))

/**
 * Family Lists's routes, composed by `family/shell/routes.tsx`. Every
 * path here needs a row in `surfaces.ts` beside it, and every page is
 * declared with `lazy()` above and mounted through `lazyElement`.
 *
 * One page draws the lists and the open list, so it stays mounted while the
 * address moves between lists.
 */
export const createFamilyListsRoutes = (
  lazyElement: (component: ComponentType, variant: SkeletonVariant) => ReactElement,
): RouteObject[] => [
  {
    path: '/family/lists',
    element: lazyElement(FamilyListsPage, 'list'),
    children: [
      { index: true, element: null },
      { path: ':boardId', element: null },
    ],
  },
]
