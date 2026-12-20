import { lazy, type ComponentType, type ReactElement } from 'react'
import type { RouteObject } from 'react-router-dom'
import type { SkeletonVariant } from '../../components/primitives/Skeleton'

const FamilyNotesPage = lazy(() => import('./index').then((m) => ({ default: m.FamilyNotesPage })))

/**
 * Family Notes's routes, composed by `family/shell/routes.tsx`. Every
 * path here needs a row in `surfaces.ts` beside it, and every page is
 * declared with `lazy()` above and mounted through `lazyElement`.
 *
 * One page draws the shelves and the open note, so it stays mounted while the
 * address moves between notes.
 */
export const createFamilyNotesRoutes = (
  lazyElement: (component: ComponentType, variant: SkeletonVariant) => ReactElement,
): RouteObject[] => [
  {
    path: '/family/notes',
    element: lazyElement(FamilyNotesPage, 'list'),
    children: [
      { index: true, element: null },
      { path: ':pageId', element: null },
    ],
  },
]
