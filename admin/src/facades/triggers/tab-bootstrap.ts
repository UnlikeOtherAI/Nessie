import { agentTriggersTabKeys } from './keys'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useSearchParams } from 'react-router-dom'
import { AgentTriggersTabSchema } from '@nessie/schemas'
import { useApiClient } from '../../providers/ApiClientProvider'
import { agentKeys } from '../agents/keys'
import { triggerKeys } from './keys'
import { paginationKeys } from '../../lib/query-keys'
import { usePageSizePreference } from '../pagination/usePageSizePreference'
import { validPageSize } from '../pagination/page-size-preference'

export const useAgentTriggersTab = (agentId: string, enabled: boolean) => {
  const api = useApiClient(), cache = useQueryClient(), [params] = useSearchParams()
  const [preferred] = usePageSizePreference('agent-done-triggers')
  const limit = validPageSize(params.get('done-limit')) ?? preferred
  const matches = params.get('done-scope') === agentId
  const cursor = matches ? params.get('done-cursor') ?? undefined : undefined
  const direction = matches && params.get('done-direction') === 'backward' ? 'backward' : 'forward'
  return useQuery({ queryKey: agentTriggersTabKeys.ready(agentId), enabled, staleTime: Infinity,
    queryFn: async () => {
      // Global gap recovery refreshes the resource keys, not this completed receipt.
      if (cache.getQueryData(agentTriggersTabKeys.ready(agentId))) return true
      const search = new URLSearchParams({ limit: String(limit), direction, ...(cursor ? { cursor } : {}) })
      const data = await api.get(`/api/agents/${agentId}/page/triggers?${search}`, AgentTriggersTabSchema)
      cache.setQueryData(agentKeys.triggers(agentId), data.triggers)
      cache.setQueryData(agentKeys.triggerActivity(agentId), data.activity)
      cache.setQueryData(agentKeys.triggerSources(agentId), data.sources)
      cache.setQueryData(paginationKeys.page(triggerKeys.agentDone(agentId), '{}', cursor, direction, limit), data.done)
      return true
    } })
}
