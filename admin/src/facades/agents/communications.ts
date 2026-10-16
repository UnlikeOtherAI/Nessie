import { useInfiniteQuery, useQuery } from '@tanstack/react-query'
import {
  AgentCommunicationDetailSchema,
  AgentCommunicationPageSchema,
  type AgentCommunicationPage,
  type ApiResponse,
} from '@nessie/schemas'

import { useApiClient } from '../../providers/ApiClientProvider'
import { agentKeys } from './keys'
import { useLayerRead } from '../../providers/LayerReadActivityProvider'

export const communicationHistoryPath = (agentId: string): string =>
  `/admin/agents/${encodeURIComponent(agentId)}/communications`

export const communicationPath = (agentId: string, communicationId: string): string =>
  `/admin/agents/${encodeURIComponent(agentId)}/communications/${encodeURIComponent(communicationId)}`

export const useAgentCommunications = (agentId?: string, options: {
  enabled?: boolean; search?: string; pageSize?: number
} = {}) => {
  const api = useApiClient()
  const search = options.search?.trim() ?? ''
  const key = agentKeys.communications(agentId, search)
  const enabled = useLayerRead(key, Boolean(agentId) && (options.enabled ?? true))
  const query = useInfiniteQuery({
    enabled,
    queryKey: key,
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) => {
      const params = new URLSearchParams({ limit: String(options.pageSize ?? 30) })
      if (pageParam) params.set('cursor', pageParam)
      if (search) params.set('q', search)
      return api.getPage<AgentCommunicationPage>(
        `/api/agents/${encodeURIComponent(agentId ?? '')}/communications?${params}`, AgentCommunicationPageSchema,
      )
    },
    getNextPageParam: (page: ApiResponse<AgentCommunicationPage>) =>
      page.meta?.hasMore ? page.meta.nextCursor ?? undefined : undefined,
    refetchInterval: 15_000,
  })
  return { ...query, items: query.data?.pages.flatMap((page) => page.data.items) ?? [] }
}

export const useAgentCommunication = (agentId?: string, communicationId?: string) => {
  const api = useApiClient()
  const key = agentKeys.communication(agentId, communicationId)
  const enabled = useLayerRead(key, Boolean(agentId && communicationId))
  return useQuery({
    enabled,
    queryKey: key,
    queryFn: () => api.get(
      `/api/agents/${encodeURIComponent(agentId ?? '')}/communications/${encodeURIComponent(communicationId ?? '')}`,
      AgentCommunicationDetailSchema,
    ),
    refetchInterval: 15_000,
  })
}
