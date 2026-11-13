import { useLayoutEffect, useMemo, type RefObject } from 'react'
import { useLocation } from 'react-router-dom'
import { isSiteAgentVisible } from '@nessie/site-agent-browser'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useTeamContentContext } from '../../providers/useTeamContentContext'
import { isCurrentTeamContent } from '../../lib/team-content-context'
import { createT3CatalogSiteAgentCapabilities, type T3CatalogPageTarget } from './t3-session/catalog-site-agent'
import { createT3CatalogTransport } from './t3-session/catalog'
import { useSiteAgentCapabilities } from '../../hooks/useSiteAgentCapabilities'

/** One registration for the existing directory, never one copy per source or
 * inferred live thread. Catalog reads re-admit the current human on the server.
 */
export const useT3CatalogSiteAgent = (root: RefObject<HTMLElement | null>, targets: readonly T3CatalogPageTarget[]) => {
  const api = useApiClient()
  const context = useTeamContentContext()
  const location = useLocation()
  const targetKey = JSON.stringify(targets.map(({ executorId, environmentId }) => ({ executorId, environmentId })))
  const scopeKey = JSON.stringify([context.generation, location.key, location.pathname, location.search, targetKey])
  const page = useMemo(() => {
    const lifetime = { active: false, scopeKey }
    // A structural copy of the actual directory targets, not a grant or a
    // persisted source catalog. The serialized key retires replaced targets.
    const identities: T3CatalogPageTarget[] = JSON.parse(targetKey)
    const visible = (element: HTMLElement) => element.isConnected && isSiteAgentVisible(element)
      && !element.closest('[data-nessie-private], [aria-disabled="true"], [inert]')
    const transport = createT3CatalogTransport(api, context)
    const definitions = context.key === null ? [] : createT3CatalogSiteAgentCapabilities(transport, {
      targets: identities,
      current: target => Boolean(lifetime.active && context.key !== null && isCurrentTeamContent(context)
        && root.current && visible(root.current) && Array.from(root.current.querySelectorAll<HTMLElement>(
          '[data-t3-environment][data-t3-executor]',
        )).some(element => element.getAttribute('data-t3-executor') === target.executorId
          && element.getAttribute('data-t3-environment') === target.environmentId && visible(element))),
    })
    return { lifetime, definitions }
  }, [api, context, root, targetKey, scopeKey])
  useLayoutEffect(() => {
    page.lifetime.active = true
    return () => { page.lifetime.active = false }
  }, [page])
  useSiteAgentCapabilities(root, page.definitions, scopeKey)
}
