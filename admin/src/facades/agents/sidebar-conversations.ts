import { useMemo } from 'react'
import { infiniteQueryOptions, useInfiniteQuery, type InfiniteData } from '@tanstack/react-query'
import { AgentConversationSummarySchema, type AgentConversationSummary, type ApiResponse } from '@nessie/schemas'
import type { ApiClient } from '../../lib/api-client'
import { useApiClient } from '../../providers/ApiClientProvider'
import { agentKeys } from './keys'

type SummaryPage = ApiResponse<AgentConversationSummary[]>
export type AgentConversationSummaryPages = InfiniteData<SummaryPage, string | undefined>

export const sidebarConversationsInfiniteQueryOptions = (
  apiClient: ApiClient, agentId: string, channelId: string, pageSize: number,
) => infiniteQueryOptions({
  queryKey: agentKeys.sidebarConversations(agentId, channelId, pageSize),
  initialPageParam: undefined as string | undefined,
  getNextPageParam: (page: SummaryPage) => page.meta?.hasMore ? page.meta.nextCursor ?? undefined : undefined,
  queryFn: ({ pageParam }): Promise<SummaryPage> => {
    const search = new URLSearchParams({ channelId, limit: String(pageSize) })
    if (pageParam) search.set('cursor', pageParam)
    return apiClient.getPage(`/api/v1/agents/${encodeURIComponent(agentId)}/conversation-summaries?${search}`, AgentConversationSummarySchema.array())
  },
})

/** A different record and key from the rich DM-home browser; all invalidations still share its family. */
export const useSidebarConversations = (agentId: string, channelId: string, pageSize: number) => {
  const apiClient = useApiClient()
  const query = useInfiniteQuery({
    ...sidebarConversationsInfiniteQueryOptions(apiClient, agentId, channelId, pageSize),
    // A failed read stays mounted while this branch is open. Retry it without
    // asking the reader to press Try again; successful lists stay event-driven.
    refetchInterval: (current) => current.state.status === 'error' ? 30_000 : false,
  })
  const data = useMemo(() => {
    const rows = new Map<string, AgentConversationSummary>()
    for (const page of query.data?.pages ?? []) {
      for (const row of page.data) if (!rows.has(row.id)) rows.set(row.id, row)
    }
    return [...rows.values()]
  }, [query.data])
  return { ...query, data }
}
