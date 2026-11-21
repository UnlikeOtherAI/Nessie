import type { ComponentType, ReactElement } from 'react'
import type { RouteObject } from 'react-router-dom'
import type { SkeletonVariant } from './components/primitives/Skeleton'
import { BrowserWindowPage, ContactFormPublicPage, DocumentWindowPage, NewsletterSubscribePage,
  NewsletterUnsubscribePage, SharedDocumentPage, SiteAgentEmbedPage, SiteAgentSignInPage, TeamArchiveReceiptPage } from './router-lazy-pages'

/** These entry points remain outside the signed-in shell, including after team revocation. */
export const createPublicRoutes = (
  lazyElement: (component: ComponentType, variant: SkeletonVariant) => ReactElement,
): RouteObject[] => [
  { path: '/team-archived', element: lazyElement(TeamArchiveReceiptPage, 'detail') },
  { path: '/shared/:token', element: lazyElement(SharedDocumentPage, 'detail') },
  { path: '/site-agent/embed/:publicId', element: lazyElement(SiteAgentEmbedPage, 'detail') },
  { path: '/site-agent/sign-in/:publicId', element: lazyElement(SiteAgentSignInPage, 'detail') },
  // The desktop shell opens a document window without the sidebar, rail or tab bar.
  { path: '/documents/:spaceId/:pageId', element: lazyElement(DocumentWindowPage, 'detail') },
  // The desktop shell opens a live browser in a window of its own, above the others.
  { path: '/browser-window/:sessionId', element: lazyElement(BrowserWindowPage, 'detail') },
  // Recipients and form visitors do not need a signed-in team session.
  { path: '/newsletter/unsubscribe/:token', element: lazyElement(NewsletterUnsubscribePage, 'detail') },
  { path: '/newsletter/subscribe/:formId', element: lazyElement(NewsletterSubscribePage, 'detail') },
  { path: '/newsletter/subscribe/:formId/:outcome', element: lazyElement(NewsletterSubscribePage, 'detail') },
  { path: '/contact/:formId', element: lazyElement(ContactFormPublicPage, 'detail') },
  { path: '/contact/:formId/:outcome', element: lazyElement(ContactFormPublicPage, 'detail') },
]
