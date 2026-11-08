import { useLayoutEffect, useMemo, type RefObject } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { isSiteAgentVisible } from '@nessie/site-agent-browser'
import { useApiClient } from '../providers/ApiClientProvider'
import { useTeamContentContext } from '../providers/useTeamContentContext'
import { isCurrentTeamContent } from '../lib/team-content-context'
import { createRetainedImportSiteAgentCapabilities } from '../lib/retained-import-site-agent'
import { createRetainedImportTransport } from '../facades/executors/retained-import-transport'
import { executorKeys } from '../facades/executors/keys'
import { useSiteAgentCapabilities } from './useSiteAgentCapabilities'

/** The shared Computer Sessions surface owns these tools; human approval stays in its private UI. */
export const useRetainedImportSiteAgent = (
  root: RefObject<HTMLElement | null>, executorId: string | undefined, source: string,
) => {
  const api = useApiClient()
  const context = useTeamContentContext()
  const queryClient = useQueryClient()
  const page = useMemo(() => {
    const lifetime = { active: false }
    const enabled = Boolean(executorId) && (source === 't3' || source === 'all')
    const capabilities = enabled && executorId ? createRetainedImportSiteAgentCapabilities({
      executorId, transport: createRetainedImportTransport(api, executorId),
      active: () => lifetime.active && context.key !== null && isCurrentTeamContent(context)
        && Boolean(root.current?.isConnected && isSiteAgentVisible(root.current))
        && !root.current?.closest('[aria-disabled="true"]'),
      blocked: () => Boolean(root.current?.querySelector('[data-retained-import-busy="true"]')),
      changed: () => {
        if (!isCurrentTeamContent(context)) return
        void queryClient.invalidateQueries({ queryKey: executorKeys.retained(context.generation, executorId) })
        void queryClient.invalidateQueries({ queryKey: executorKeys.catalogs })
      },
    }) : []
    return { lifetime, capabilities }
  }, [api, context, executorId, queryClient, root, source])
  useLayoutEffect(() => {
    page.lifetime.active = true
    return () => { page.lifetime.active = false }
  }, [page])
  useSiteAgentCapabilities(root, page.capabilities, `${context.generation}:${executorId ?? 'none'}:${source}`)
}
