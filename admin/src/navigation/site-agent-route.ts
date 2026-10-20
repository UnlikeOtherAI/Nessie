import { matchPath } from 'react-router-dom'
import { SITE_AGENT_ROUTE_TEMPLATES } from '@nessie/schemas'
import { matchSurface } from './surfaces'

/** Only declared, classified routes get a procedure identity; route values never leave in this field. */
export const siteAgentRouteTemplate = (pathname: string): string | null => {
  if (!matchSurface(pathname)) return null
  const templates = [...SITE_AGENT_ROUTE_TEMPLATES].sort((left, right) =>
    (left.match(/:/g)?.length ?? 0) - (right.match(/:/g)?.length ?? 0))
  return templates.find((path) => matchPath({ path, end: true }, pathname)) ?? null
}
