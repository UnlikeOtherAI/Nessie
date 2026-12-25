import { isPrivateFinanceSiteAgentRoute } from '../lib/site-agent-page'
import { screenDocumentTitle, screenTitleFor } from './screen'
import { siteAgentRouteTemplate } from './site-agent-template'

export { isPrivateFinanceSiteAgentRoute, siteAgentRouteTemplate }

/** Help/Chat selection is assistant presentation; every other URL part still fences page evidence. */
export const siteAgentPageAddress = ({ origin, pathname, search, hash }: {
  origin: string; pathname: string; search: string; hash: string
}): string => {
  const params = new URLSearchParams(search)
  params.delete('assistant')
  return `${origin}${pathname}?${params}${hash}`
}

/**
 * Whether the page assistant is offered on this page at all. A declared route
 * outside `SITE_AGENT_ROUTE_TEMPLATES` is a deliberate exclusion: no doorway,
 * no open rail and no page roots for the frame to read. The family frame has
 * no rail; the supervision readers (a supervised member's conversations, the
 * safeguarding cases) show a child's words, which no model may read through
 * the page (admin/test/site-agent-pilot.test.ts holds the list and reasons).
 */
export const siteAgentOffersRoute = (pathname: string): boolean => siteAgentRouteTemplate(pathname) !== null

export const siteAgentPageTitle = (pathname: string, financeTitle: string, remoteTitle?: string): string =>
  (isPrivateFinanceSiteAgentRoute(pathname)
    ? financeTitle : remoteTitle ?? screenDocumentTitle(screenTitleFor(pathname))).slice(0, 200)

export const siteAgentObservationRoots = (pathname: string, roots: readonly Element[]): readonly Element[] => {
  if (!isPrivateFinanceSiteAgentRoute(pathname)) return roots
  return roots.flatMap((root) => [
    ...root.querySelectorAll('[data-nessie-finance-navigation], [data-nessie-finance-help]'),
  ])
    .filter((root) => !root.closest('[data-nessie-private], [data-nessie-site-agent-ignore]'))
}
