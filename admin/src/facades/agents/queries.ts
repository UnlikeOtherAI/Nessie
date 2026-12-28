import { z } from 'zod'
import { useCallback, useMemo } from 'react'
import { ApiClientError } from '@nessie/client-core'
import {
  AgentAvailabilityProjectionSchema,
  AgentConversationSuggestionsSchema,
  AgentRecordSchema,
  type AgentActivityResponse,
  type AgentAvailabilityProjection,
  type AgentChild,
  type AgentConversationRecord,
  type AgentDocumentsResponse,
  type AgentModelOption,
  type AgentRunFailuresResponse,
  type AgentStatusResponse,
  type ApiResponse,
  type ToolCallEntry,
} from '@nessie/schemas'
import {
  infiniteQueryOptions,
  keepPreviousData,
  queryOptions,
  useInfiniteQuery,
  useQuery,
  useQueryClient,
  type InfiniteData,
  type QueryKey,
} from '@tanstack/react-query'
import type { AgentRecord, ApiClient } from '../../lib/api-client'
import { runInAdmittedTeamContent, type TeamContentContext } from '../../lib/team-content-context'
import { withQueryParams } from '../../lib/url'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useTeamContentContext } from '../../providers/useTeamContentContext'
import { usePagedList } from '../pagination/usePagedList'
import { useAdmittedQuery, useApiQuery } from '../shared/api-hooks'
import { sameConversationList } from './conversations/conversation-list-state'
import { useConversationPageFailure } from './conversations/useConversationPageFailure'
import { agentKeys } from './keys'

export type AgentListScope = 'all' | 'visible'
export type PausedPrivateAgentCount = { count: number }

export const useAgents = (options?: { enabled?: boolean; scope?: AgentListScope }) => {
  const scope = options?.scope ?? 'visible'
  return useApiQuery<AgentRecord[]>({
    enabled: options?.enabled ?? true,
    path: scope === 'all' ? '/api/v1/agents?scope=all' : '/api/v1/agents',
    queryKey: scope === 'all' ? agentKeys.allScopes : agentKeys.all,
    schema: AgentRecordSchema.array(),
  })
}

export const agentDetailQueryOptions = (apiClient: ApiClient, content: TeamContentContext, agentId?: string) =>
  queryOptions<AgentRecord>({
    enabled: content.key !== null && Boolean(agentId),
    queryFn: () =>
      runInAdmittedTeamContent(content, () =>
        apiClient.get(`/api/v1/agents/${encodeURIComponent(agentId ?? '')}`, AgentRecordSchema),
      ),
    queryKey: agentKeys.detail(agentId, content.generation),
    refetchInterval: (query) =>
      query.state.status === 'error'
      && !(query.state.error instanceof ApiClientError && query.state.error.status === 404)
        ? 15_000
        : false,
    staleTime: 30_000,
  })

export const useAgentDetail = (agentId?: string) => {
  const apiClient = useApiClient()
  const content = useTeamContentContext()
  const query = useQuery(agentDetailQueryOptions(apiClient, content, agentId))
  return { ...query, data: content.key === null ? undefined : query.data }
}

export const useChannelPlaceableAgents = () => {
  const visible = useAgents()
  const allScopes = useAgents({ scope: 'all' })

  const data = useMemo(() => {
    const rows = visible.data ?? []
    if (!allScopes.data) return rows
    const known = new Set(rows.map((agent) => agent.id))
    return [
      ...rows,
      ...allScopes.data.filter(
        (agent) => !known.has(agent.id) && agent.systemManaged === true && agent.surfacePolicy !== 'dm_only',
      ),
    ]
  }, [allScopes.data, visible.data])

  return {
    data,
    isError: visible.isError,
    isPending: visible.isPending,
    systemAgentsPending: allScopes.isPending,
  }
}

export const usePausedPrivateAgentCount = (enabled: boolean) =>
  useApiQuery<PausedPrivateAgentCount>({
    enabled,
    path: '/api/v1/agents/paused-private-count',
    queryKey: agentKeys.pausedPrivateCount,
  })

export const useAgentModelOptions = (agentId?: string, options?: {
  privateCreate?: boolean; enabled?: boolean; bindingId?: string | null
}) => {
  const content = useTeamContentContext()
  const scope = content.generation
  const privateCreate = !agentId && options?.privateCreate === true
  const catalogue = agentId ?? (privateCreate ? 'private-create' : 'create')

  return useAdmittedQuery<AgentModelOption[]>({
    enabled: options?.enabled ?? true,
    path: agentId
      ? withQueryParams('/api/v1/agents/models', { agentId })
      : privateCreate ? '/api/v1/agents/models?scope=private_create' : '/api/v1/agents/models',
    placeholderData: (previousData, previousQuery) =>
      previousQuery !== undefined && previousQuery.queryKey.at(-1) === scope && previousQuery.queryKey[2] === catalogue
        ? previousData
        : undefined,
    queryKey: (generation) => agentKeys.modelOptions(agentId, generation, privateCreate, options?.bindingId),
    staleTime: 60_000,
  })
}

export const fetchAgentStatus = (apiClient: ApiClient, agentId: string): Promise<AgentStatusResponse> =>
  apiClient.get(`/api/v1/agents/${agentId}/status`)

export const useAgentStatus = (agentId?: string) =>
  useApiQuery<AgentStatusResponse>({
    enabled: Boolean(agentId),
    // This response targets Stop. Never offer the previous agent's run
    // under another agent's name while their status is loading.
    queryFn: (apiClient) => fetchAgentStatus(apiClient, agentId ?? ''),
    queryKey: agentKeys.status(agentId),
  })

export const useAgentAvailability = (agentId?: string, enabled = true) => {
  const content = useTeamContentContext()
  const scope = content.generation
  return useAdmittedQuery<AgentAvailabilityProjection>({
    enabled: Boolean(agentId) && enabled,
    path: `/api/v1/agents/${agentId ?? ''}/availability`,
    placeholderData: (previousData, previousQuery) =>
      previousQuery !== undefined && previousQuery.queryKey[1] === agentId && previousQuery.queryKey.at(-1) === scope
        ? previousData
        : undefined,
    queryKey: (generation) => agentKeys.availability(agentId, generation),
    refetchInterval: 30_000,
    schema: AgentAvailabilityProjectionSchema,
  })
}

export const useAgentActivity = (agentId?: string) =>
  useApiQuery<AgentActivityResponse>({
    enabled: Boolean(agentId),
    keepPrevious: true,
    path: `/api/v1/agents/${agentId}/activity`,
    queryKey: agentKeys.activity(agentId),
  })

export const useAgentRunFailures = (agentId?: string) =>
  useApiQuery<AgentRunFailuresResponse>({
    enabled: Boolean(agentId),
    keepPrevious: true,
    path: `/api/v1/agents/${agentId}/run-failures`,
    queryKey: agentKeys.runFailures(agentId),
  })

export const useAgentChildren = (agentId?: string) =>
  useApiQuery<AgentChild[]>({
    enabled: Boolean(agentId),
    keepPrevious: true,
    path: `/api/v1/agents/${agentId}/children`,
    queryKey: agentKeys.children(agentId),
  })

export const fetchAgentDocuments = (apiClient: ApiClient, agentId: string): Promise<AgentDocumentsResponse> =>
  apiClient.get(`/api/v1/agents/${agentId}/docs`)

export const useAgentDocuments = (agentId?: string) =>
  useApiQuery<AgentDocumentsResponse>({
    enabled: Boolean(agentId),
    keepPrevious: true,
    queryFn: (apiClient) => fetchAgentDocuments(apiClient, agentId as string),
    queryKey: agentKeys.documents(agentId),
  })

export type AgentConversationPage = ApiResponse<AgentConversationRecord[]>
export type AgentConversationPages = InfiniteData<AgentConversationPage, string | undefined>
export type AgentConversationRoom = {
  channelId: string | null
  pageSize: number | null
  search?: string
  /** Workspace threads of this kind instead of conversations, which leave them out. */
  work?: 'ticket' | 'document' | 'event'
  /** With `work`: one project's workspace threads only (a project conversation's Tickets tab). */
  projectId?: string
  /** An agent DM's two halves: what a source reports into (`only`), or the chats (`exclude`). */
  bound?: 'only' | 'exclude'
}

const agentConversationsPath = (
  agentId: string,
  cursor: string | undefined,
  room: AgentConversationRoom | null,
): string =>
  withQueryParams(`/api/v1/agents/${encodeURIComponent(agentId)}/conversations`, {
    channelId: room?.channelId ?? undefined,
    cursor,
    limit: room?.pageSize ?? undefined,
    q: room?.search?.trim() || undefined,
    work: room?.work,
    projectId: room?.work ? room.projectId : undefined,
    bound: room?.bound,
  })

export const agentConversationsInfiniteQueryOptions = (
  apiClient: ApiClient,
  agentId: string,
  room: AgentConversationRoom | null = null,
) =>
  infiniteQueryOptions<AgentConversationPage, Error, AgentConversationPages, QueryKey, string | undefined>({
    getNextPageParam: (lastPage) => (lastPage.meta?.hasMore ? lastPage.meta.nextCursor ?? undefined : undefined),
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) =>
      apiClient.getPage<AgentConversationRecord[]>(agentConversationsPath(agentId, pageParam, room)),
    queryKey: room
      ? room.channelId
        ? agentKeys.roomConversations(agentId, room.channelId, room.pageSize, room.search?.trim() ?? '',
          room.bound ?? '')
        : agentKeys.browsedConversations(agentId, room.pageSize, room.search?.trim() ?? '', room.work ?? '',
          room.bound ?? '', room.work ? room.projectId ?? '' : '')
      : agentKeys.conversations(agentId),
  })

export const flattenAgentConversationPages = (pages: AgentConversationPages | undefined): AgentConversationRecord[] => {
  if (!pages) return []
  const byId = new Map<string, AgentConversationRecord>()
  for (const page of pages.pages) {
    for (const conversation of page.data) {
      if (!byId.has(conversation.id)) byId.set(conversation.id, conversation)
    }
  }
  return [...byId.values()]
}

export const useAgentConversations = (
  agentId?: string,
  options: {
    enabled?: boolean
    refetchInterval?: number | ((conversations: AgentConversationRecord[]) => number)
    room?: AgentConversationRoom | null
  } = {},
) => {
  const apiClient = useApiClient()
  const { refetchInterval } = options
  const room = options.room ?? null

  const queryOptions = agentConversationsInfiniteQueryOptions(apiClient, agentId ?? '', room)
  const query = useInfiniteQuery({
    ...queryOptions,
    enabled: Boolean(agentId) && (options.enabled ?? true),
    placeholderData: room
      ? (previousData, previousQuery) =>
          sameConversationList(previousQuery?.queryKey, queryOptions.queryKey) ? previousData : undefined
      : keepPreviousData,
    ...(refetchInterval === undefined
      ? {}
      : {
          refetchInterval: typeof refetchInterval === 'function'
            ? (state: { state: { data?: Parameters<typeof flattenAgentConversationPages>[0] } }) =>
                refetchInterval(flattenAgentConversationPages(state.state.data))
            : refetchInterval,
        }),
  })
  const conversations = useMemo(() => flattenAgentConversationPages(query.data), [query.data])
  const pageFailure = useConversationPageFailure(
    queryOptions.queryKey, query, query.data?.pages.at(-1)?.meta?.nextCursor,
  )
  return { ...query, data: conversations, pageFailure }
}

const LATEST_CONVERSATION_PAGE_SIZE = 15

export const useLatestAgentConversation = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()
  return useCallback(
    async (input: { agentId: string; channelId: string }) => {
      const page = await queryClient.fetchQuery({
        queryFn: () =>
          apiClient.getPage<AgentConversationRecord[]>(
            agentConversationsPath(input.agentId, undefined, {
              channelId: input.channelId,
              pageSize: LATEST_CONVERSATION_PAGE_SIZE,
            }),
          ),
        queryKey: agentKeys.latestConversation(input.agentId, input.channelId),
        staleTime: 0,
      })
      return page.data.find((conversation) => !conversation.ticket && !conversation.document) ?? null
    },
    [apiClient, queryClient],
  )
}

export const useRunToolCalls = (agentId?: string, runId?: string) =>
  useApiQuery<ToolCallEntry[]>({
    enabled: Boolean(agentId && runId),
    keepPrevious: true,
    path: `/api/v1/agents/${agentId}/runs/${runId}/tools`,
    queryKey: agentKeys.runTools(agentId, runId),
  })

export const CONVERSATION_SUGGESTIONS_REUSE_MS = 10_000

export const useAgentConversationSuggestions = (agentId: string, channelId: string) =>
  useApiQuery({
    gcTime: CONVERSATION_SUGGESTIONS_REUSE_MS,
    path: withQueryParams(`/api/v1/agents/${encodeURIComponent(agentId)}/conversation-suggestions`, { channelId }),
    placeholderData: undefined,
    queryKey: agentKeys.suggestions(agentId, channelId),
    refetchInterval: (query) => (query.state.data?.refreshing ? 3_000 : 60_000),
    retry: false,
    schema: AgentConversationSuggestionsSchema,
    staleTime: CONVERSATION_SUGGESTIONS_REUSE_MS,
  })

export const useAgentList = (tab: 'mine' | 'shared' | 'built-in') =>
  usePagedList<AgentRecord>({
    params: { listTab: tab, scope: 'all' },
    path: '/api/v1/agents',
    preferenceKey: 'agents',
    queryKey: agentKeys.all,
    schema: AgentRecordSchema.array(),
    scope: tab,
  })

const RetiredIdsSchema = z.string().uuid().array()

export const useRetiredAgentIds = () =>
  useAdmittedQuery<string[]>({
    path: '/api/v1/agents/retired-identities',
    queryKey: (generation) => agentKeys.retired(generation),
    schema: RetiredIdsSchema,
  })
