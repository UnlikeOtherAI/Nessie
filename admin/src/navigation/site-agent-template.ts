import { matchRoutePath } from '../lib/route-match'
import { SITE_AGENT_ROUTE_TEMPLATES } from '@nessie/schemas/site-agent-routes'

/** Only explicitly registered routes get a procedure identity; route values never leave in this field. */
export const siteAgentRouteTemplate = (pathname: string): string | null => {
  const templates = [...SITE_AGENT_ROUTE_TEMPLATES].sort((left, right) =>
    Number(left.includes('*')) - Number(right.includes('*'))
      || (left.match(/:/g)?.length ?? 0) - (right.match(/:/g)?.length ?? 0))
  return templates.find((path) => matchRoutePath(path, pathname)) ?? null
}
