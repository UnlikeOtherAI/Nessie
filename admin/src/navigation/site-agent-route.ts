import { matchPath } from 'react-router-dom'
import { SITE_AGENT_ROUTE_TEMPLATES } from '@nessie/schemas'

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
