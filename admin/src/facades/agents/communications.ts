import { useInfiniteQuery, useQuery } from '@tanstack/react-query'
import {
  AgentCommunicationDetailSchema,
  AgentCommunicationPageSchema,
  type AgentCommunicationPage,
  type ApiResponse,
} from '@nessie/schemas'

import { useApiClient } from '../../providers/ApiClientProvider'
import { agentKeys } from './keys'
import { useConversationPageFailure } from './conversations/useConversationPageFailure'

export const communicationHistoryPath = (agentId: string): string =>
  `/admin/agents/${encodeURIComponent(agentId)}/communications`

export const communicationPath = (agentId: string, communicationId: string): string =>
  `/admin/agents/${encodeURIComponent(agentId)}/communications/${encodeURIComponent(communicationId)}`

export const useAgentCommunications = (agentId?: string, options: {
  enabled?: boolean; search?: string; pageSize?: number
} = {}) => {
  const api = useApiClient()
  const search = options.search?.trim() ?? ''
  const queryKey = agentKeys.communications(agentId, search)
  const query = useInfiniteQuery({
    enabled: Boolean(agentId) && (options.enabled ?? true),
    queryKey,
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) => {
      const params = new URLSearchParams({ limit: String(options.pageSize ?? 30) })
      if (pageParam) params.set('cursor', pageParam)
      if (search) params.set('q', search)
      return api.getPage<AgentCommunicationPage>(
        `/api/v1/agents/${encodeURIComponent(agentId ?? '')}/communications?${params}`, AgentCommunicationPageSchema,
      )
    },
    getNextPageParam: (page: ApiResponse<AgentCommunicationPage>) =>
      page.meta?.hasMore ? page.meta.nextCursor ?? undefined : undefined,
    refetchInterval: 15_000,
  })
  const pageFailure = useConversationPageFailure(queryKey, query, query.data?.pages.at(-1)?.meta?.nextCursor)
  return { ...query, pageFailure, items: query.data?.pages.flatMap((page) => page.data.items) ?? [] }
}

export const useAgentCommunication = (agentId?: string, communicationId?: string) => {
  const api = useApiClient()
  return useQuery({
    enabled: Boolean(agentId && communicationId),
    queryKey: agentKeys.communication(agentId, communicationId),
    queryFn: () => api.get(
      `/api/v1/agents/${encodeURIComponent(agentId ?? '')}/communications/${encodeURIComponent(communicationId ?? '')}`,
      AgentCommunicationDetailSchema,
    ),
    refetchInterval: 15_000,
  })
}
