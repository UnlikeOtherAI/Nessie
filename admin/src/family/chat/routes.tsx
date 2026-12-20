import { lazy, type ComponentType, type ReactElement } from 'react'
import type { RouteObject } from 'react-router-dom'
import type { SkeletonVariant } from '../../components/primitives/Skeleton'

const FamilyChatPage = lazy(() => import('./index').then((m) => ({ default: m.FamilyChatPage })))
const FamilyNewChatPage = lazy(() => import('./index').then((m) => ({ default: m.FamilyNewChatPage })))

/**
 * Family Chat's routes, composed by `family/shell/routes.tsx`. Every
 * path here needs a row in `surfaces.ts` beside it, and every page is
 * declared with `lazy()` above and mounted through `lazyElement`.
 *
 * One page draws the list and the open chat; it stays mounted while New chat
 * opens over it, as `/channels/new` does over Channels.
 */
export const createFamilyChatRoutes = (
  lazyElement: (component: ComponentType, variant: SkeletonVariant) => ReactElement,
): RouteObject[] => [
  {
    path: '/family/chat',
    element: lazyElement(FamilyChatPage, 'list'),
    children: [
      { index: true, element: null },
      { path: 'new', element: lazyElement(FamilyNewChatPage, 'list') },
      { path: ':channelId/threads/:threadId/replies/:rootMessageId', element: null },
      { path: ':channelId', element: null },
    ],
  },
]
