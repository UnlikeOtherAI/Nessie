import { matchPath } from 'react-router-dom'
import { SITE_AGENT_ROUTE_TEMPLATES } from '@nessie/schemas'
import { screenDocumentTitle, screenTitleFor } from './screen'

/** Help/Chat selection is assistant presentation; every other URL part still fences page evidence. */
export const siteAgentPageAddress = ({ origin, pathname, search, hash }: {
  origin: string; pathname: string; search: string; hash: string
}): string => {
  const params = new URLSearchParams(search)
  params.delete('assistant')
  return `${origin}${pathname}?${params}${hash}`
}

/** Only explicitly registered routes get a procedure identity; route values never leave in this field. */
export const siteAgentRouteTemplate = (pathname: string): string | null => {
  const templates = [...SITE_AGENT_ROUTE_TEMPLATES].sort((left, right) =>
    Number(left.includes('*')) - Number(right.includes('*'))
      || (left.match(/:/g)?.length ?? 0) - (right.match(/:/g)?.length ?? 0))
  return templates.find((path) => matchPath({ path, end: true }, pathname)) ?? null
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

/**
 * Live Finance keeps its Help doorway and exposes only its safe section navigation
 * and the owner of its written-help page function (`FinanceLiveHelp`).
 */
export const isPrivateFinanceSiteAgentRoute = (pathname: string): boolean =>
  /^\/finance(?:\/live(?:\/|$)|\/?$)/i.test(pathname)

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
