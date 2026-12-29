import type { ComponentType, ReactElement } from 'react'
import type { RouteObject } from 'react-router-dom'
import type { SkeletonVariant } from './components/primitives/Skeleton'
import {
  DevBuilderellaPage, DevBuildPage, DevCiPage, DevComputerPage, DevDeepTestAgreementPage, DevDeepTestExampleFindingPage,
  DevDeepTestExamplePage, DevDeepTestPage, DevMachinesPage, DevModelPreferencesPage, DevSessionLogPage,
  DevSessionPage, DevSessionsPage, DevTicketPage, DevWorkDoorwayPage, DevWorkPage,
} from './router-lazy-pages'

/**
 * Dev's pages. DevSidebarNav lists the tickets being developed and the coding
 * sessions behind them; DeepTest's pages are described in
 * docs/testing/deep-test-screens.md.
 */
export const createDevRoutes = (
  lazyElement: (component: ComponentType, variant: SkeletonVariant) => ReactElement,
): RouteObject[] => [
  { path: '/dev/computers/:executorId', element: lazyElement(DevComputerPage, 'detail') },
  { path: '/dev/builderella', element: lazyElement(DevBuilderellaPage, 'detail') },
  { path: '/dev/failing-ci', element: lazyElement(DevCiPage, 'detail') },
  { path: '/dev/model-preferences', element: lazyElement(DevModelPreferencesPage, 'detail') },
  { path: '/dev/deeptest', element: lazyElement(DevDeepTestPage, 'detail') },
  { path: '/dev/deeptest/agreement', element: lazyElement(DevDeepTestAgreementPage, 'detail') },
  { path: '/dev/deeptest/example', element: lazyElement(DevDeepTestExamplePage, 'detail') },
  { path: '/dev/deeptest/example/findings/:findingId', element: lazyElement(DevDeepTestExampleFindingPage, 'detail') },
  { path: '/dev/builds/:buildId', element: lazyElement(DevBuildPage, 'detail') },
  { path: '/dev/machines', element: lazyElement(DevMachinesPage, 'detail') },
  { path: '/dev/sessions', element: lazyElement(DevSessionsPage, 'list') },
  { path: '/dev/work', element: lazyElement(DevWorkDoorwayPage, 'detail') },
  { path: '/dev/work/:taskId', element: lazyElement(DevTicketPage, 'detail') },
  { path: '/dev/work/:taskId/sessions/:sessionId', element: lazyElement(DevSessionLogPage, 'detail') },
  { path: '/dev', element: lazyElement(DevWorkPage, 'list') },
  { path: '/dev/t3/:executorId/:sessionId', element: lazyElement(DevSessionPage, 'detail') },
  { path: '/dev/:executorId/:sessionId', element: lazyElement(DevSessionPage, 'detail') },
]
