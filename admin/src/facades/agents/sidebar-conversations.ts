import { useMemo } from 'react'
import { infiniteQueryOptions, useInfiniteQuery, type InfiniteData } from '@tanstack/react-query'
import { AgentConversationSummarySchema, type AgentConversationSummary, type ApiResponse } from '@nessie/schemas'
import type { ApiClient } from '../../lib/api-client'
import { useApiClient } from '../../providers/ApiClientProvider'
import { agentKeys } from './keys'
import { useConversationPageFailure } from './conversations/useConversationPageFailure'

type SummaryPage = ApiResponse<AgentConversationSummary[]>
export type AgentConversationSummaryPages = InfiniteData<SummaryPage, string | undefined>

/**
 * `bound` names the half of the DM's list: `only` its Ongoing section, the
 * conversations a source reports into, and `exclude` the chats under it.
 */
export type SidebarConversationsHalf = 'only' | 'exclude'

export const sidebarConversationsInfiniteQueryOptions = (
  apiClient: ApiClient, agentId: string, channelId: string, pageSize: number, bound: SidebarConversationsHalf,
) => infiniteQueryOptions({
  queryKey: agentKeys.sidebarConversations(agentId, channelId, pageSize, bound),
  initialPageParam: undefined as string | undefined,
  getNextPageParam: (page: SummaryPage) => page.meta?.hasMore ? page.meta.nextCursor ?? undefined : undefined,
  queryFn: ({ pageParam }): Promise<SummaryPage> => {
    const search = new URLSearchParams({ channelId, limit: String(pageSize), bound })
    if (pageParam) search.set('cursor', pageParam)
    return apiClient.getPage(`/api/v1/agents/${encodeURIComponent(agentId)}/conversation-summaries?${search}`, AgentConversationSummarySchema.array())
  },
})

/** A different record and key from the rich DM-home browser; all invalidations still share its family. */
export const useSidebarConversations = (
  agentId: string, channelId: string, pageSize: number, bound: SidebarConversationsHalf,
) => {
  const apiClient = useApiClient()
  const options = sidebarConversationsInfiniteQueryOptions(apiClient, agentId, channelId, pageSize, bound)
  const query = useInfiniteQuery({
    ...options,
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
  const pageFailure = useConversationPageFailure(options.queryKey, query, query.data?.pages.at(-1)?.meta?.nextCursor)
  return { ...query, data, pageFailure }
}
