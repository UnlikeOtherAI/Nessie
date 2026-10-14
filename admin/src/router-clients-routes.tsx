import type { ComponentType, ReactElement } from 'react'
import type { RouteObject } from 'react-router-dom'
import type { SkeletonVariant } from './components/primitives/Skeleton'
import {
  CommsAccountsPage,
  CommsActivityPage,
  CommsBusinessDetailPage,
  CommsBusinessesPage,
  CommsConnectMetaPage,
  CommsContactDetailPage,
  CommsContactsPage,
  CommsCrmFieldsPage,
  CommsCrmSettingsPage,
  CommsCustomerDetailPage,
  CommsDashboardPage,
  CommsLocationsPage,
  CommsNewsletterCampaignPage,
  CommsNewsletterContentPage,
  CommsNewsletterPage,
  CommsObjectsPage,
  CommsPage,
  CommsProfileModelPage,
  CommsRecordDetailPage,
  CommsSavedRepliesPage,
} from './router-lazy-pages'

/** Clients routes share the shell's one loading renderer and navigation registry. */
export const createClientsRoutes = (
  lazyElement: (component: ComponentType, variant: SkeletonVariant) => ReactElement,
): RouteObject[] => [
  { path: '/comms/dashboard', element: lazyElement(CommsDashboardPage, 'detail') },

  { path: '/comms/inbox', element: lazyElement(CommsPage, 'feed') },
  { path: '/comms/conversations/:id', element: lazyElement(CommsPage, 'feed') },
  { path: '/comms/conversations/:id/client', element: lazyElement(CommsPage, 'detail') },
  { path: '/comms/accounts', element: lazyElement(CommsAccountsPage, 'list') },
  { path: '/comms/accounts/connect', element: lazyElement(CommsConnectMetaPage, 'detail') },
  { path: '/comms/accounts/:id/activity/threads/:threadId/replies/:rootMessageId',
    element: lazyElement(CommsActivityPage, 'detail') },
  { path: '/comms/accounts/:id/activity/threads/:threadId', element: lazyElement(CommsActivityPage, 'detail') },
  { path: '/comms/accounts/:id/activity', element: lazyElement(CommsActivityPage, 'detail') },
  { path: '/comms/accounts/:id', element: lazyElement(CommsAccountsPage, 'detail') },
  { path: '/comms/customers', element: lazyElement(CommsContactsPage, 'list') },
  { path: '/comms/customers/:contactId', element: lazyElement(CommsContactDetailPage, 'detail') },
  { path: '/comms/customers/:provider/:teamId/:recordId', element: lazyElement(CommsCustomerDetailPage, 'detail') },
  { path: '/comms/locations', element: lazyElement(CommsLocationsPage, 'list') },
  { path: '/comms/objects/:provider/:teamId', element: lazyElement(CommsObjectsPage, 'list') },
  { path: '/comms/objects/:provider/:teamId/:objectId', element: lazyElement(CommsObjectsPage, 'list') },
  { path: '/comms/records/:provider/:teamId/:objectId/:recordId', element: lazyElement(CommsRecordDetailPage, 'detail') },
  { path: '/comms/profile-model/:provider/:teamId', element: lazyElement(CommsProfileModelPage, 'detail') },
  { path: '/comms/businesses', element: lazyElement(CommsBusinessesPage, 'list') },
  { path: '/comms/businesses/:provider/:teamId/:recordId', element: lazyElement(CommsBusinessDetailPage, 'detail') },
  { path: '/comms/fields/:kind', element: lazyElement(CommsCrmFieldsPage, 'detail') },
  { path: '/comms/crm-settings', element: lazyElement(CommsCrmSettingsPage, 'detail') },
  { path: '/comms/saved-replies', element: lazyElement(CommsSavedRepliesPage, 'detail') },
  { path: '/comms/newsletter', element: lazyElement(CommsNewsletterPage, 'detail') },
  { path: '/comms/newsletter/campaigns/:campaignId', element: lazyElement(CommsNewsletterCampaignPage, 'detail') },
  { path: '/comms/newsletter/campaigns/:campaignId/content', element: lazyElement(CommsNewsletterContentPage, 'detail') },
]
