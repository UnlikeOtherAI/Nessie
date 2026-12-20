import { lazy, type ComponentType, type ReactElement } from 'react'
import type { RouteObject } from 'react-router-dom'
import type { SkeletonVariant } from '../../components/primitives/Skeleton'

const FamilyParentsPage = lazy(() => import('./index').then((m) => ({ default: m.FamilyParentsPage })))
const FamilyChildPage = lazy(() => import('./index').then((m) => ({ default: m.FamilyChildPage })))
const FamilyPeoplePage = lazy(() => import('./index').then((m) => ({ default: m.FamilyPeoplePage })))
const FamilyPlanPage = lazy(() => import('./index').then((m) => ({ default: m.FamilyPlanPage })))

/**
 * Family Parents's routes, composed by `family/shell/routes.tsx`. Every
 * path here needs a row in `surfaces.ts` beside it, and every page is
 * declared with `lazy()` above and mounted through `lazyElement`.
 *
 * One page draws a child, their chats and the chat open among them, so it
 * stays mounted while the address moves between chats.
 */
export const createFamilyParentsRoutes = (
  lazyElement: (component: ComponentType, variant: SkeletonVariant) => ReactElement,
): RouteObject[] => [
  { path: '/family/parents', element: lazyElement(FamilyParentsPage, 'detail') },
  { path: '/family/parents/people', element: lazyElement(FamilyPeoplePage, 'list') },
  { path: '/family/parents/plan', element: lazyElement(FamilyPlanPage, 'detail') },
  {
    path: '/family/parents/children/:userId',
    element: lazyElement(FamilyChildPage, 'detail'),
    children: [
      { index: true, element: null },
      { path: 'chats/:threadId', element: null },
      { path: 'memories', element: null },
    ],
  },
]
