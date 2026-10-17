import { useCallback, useMemo } from 'react'
import { AgentAvailabilityProjectionSchema, AgentDirectoryRecordSchema, AgentRecordSchema, AgentConversationSuggestionsSchema } from '@nessie/schemas'
import {
  infiniteQueryOptions,
  keepPreviousData,
  useInfiniteQuery,
  useQuery,
  useQueryClient,
  type InfiniteData,
  type QueryKey,
} from '@tanstack/react-query'
import type {
  AgentModelOption,
  AgentRecord,
  AgentDirectoryRecord,
  AgentAvailabilityProjection,
  AgentActivityResponse,
  AgentChild,
  AgentConversationRecord,
  AgentDocumentsResponse,
  AgentRunFailuresResponse,
  AgentStatusResponse,
  ApiResponse,
  ToolCallEntry,
} from '@nessie/schemas'
import type { ApiClient } from '../../lib/api-client'
import { usePagedList } from '../pagination/usePagedList'
import { agentKeys } from './keys'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useTeamContentContext } from '../../providers/useTeamContentContext'
import { runInAdmittedTeamContent } from '../../lib/team-content-context'
import { useLayerRead } from '../../providers/LayerReadActivityProvider'

export type AgentListScope = 'all' | 'visible'

export type PausedPrivateAgentCount = { count: number }

export const isVisibleAgent = (agent: Pick<AgentDirectoryRecord, 'systemManaged' | 'agentKind'>): boolean =>
  !agent.systemManaged && agent.agentKind !== 'personal_assistant'

/** One compact entitled superset shared by shell identities and placement. */
export const useAgents = (options?: { enabled?: boolean; scope?: AgentListScope }) => {
  const apiClient = useApiClient()
  const scope = options?.scope ?? 'visible'
  const enabled = useLayerRead(agentKeys.directory, options?.enabled ?? true)
  const query = useQuery<AgentDirectoryRecord[]>({
    queryKey: agentKeys.directory,
    queryFn: () => apiClient.get('/api/agents/directory', AgentDirectoryRecordSchema.array()),
    enabled,
  })
  const data = useMemo(() => scope === 'all' ? query.data : query.data?.filter(isVisibleAgent), [query.data, scope])
  return { ...query, data }
}

/** Shared by the owning page and its navigation-intent prewarm. */
export const fetchAgentRecord = (apiClient: ApiClient, agentId: string): Promise<AgentRecord> =>
  apiClient.get(`/api/agents/${agentId}`, AgentRecordSchema)

/** Configuration is read only when its existing owning surface is opened. */
export const useAgentRecord = (agentId?: string, enabled = true) => {
  const apiClient = useApiClient()
  const key = agentKeys.record(agentId)
  const active = useLayerRead(key, Boolean(agentId) && enabled)
  return useQuery({
    queryKey: key,
    queryFn: () => fetchAgentRecord(apiClient, agentId ?? ''),
    enabled: active,
    retry: false,
  })
}

/** The server's surface policy controls which directory entries a room may hold. */
export const useChannelPlaceableAgents = () => {
  const query = useAgents({ scope: 'all' })
  const data = useMemo(() => query.data?.filter((agent) =>
    !agent.systemManaged && agent.agentKind !== 'personal_assistant'
    || agent.systemManaged === true && agent.surfacePolicy !== 'dm_only') ?? [], [query.data])
  return { data, isError: query.isError, isPending: query.isPending, systemAgentsPending: query.isPending }
}

/** Owner-only aggregate for the Members tree; it never fetches private rows. */
export const usePausedPrivateAgentCount = (enabled: boolean) => {
  const apiClient = useApiClient()
  const active = useLayerRead(agentKeys.pausedPrivateCount, enabled)
  return useQuery<PausedPrivateAgentCount>({
    enabled: active,
    queryKey: agentKeys.pausedPrivateCount,
    queryFn: () => apiClient.get('/api/agents/paused-private-count'),
  })
}

export const useAgentModelOptions = (agentId?: string, options?: { privateCreate?: boolean; enabled?: boolean }) => {
  const apiClient = useApiClient()
  const content = useTeamContentContext()
  const scope = content.generation
  const privateCreate = !agentId && options?.privateCreate === true
  const catalogue = agentId ?? (privateCreate ? 'private-create' : 'create')
  const key = agentKeys.modelOptions(agentId, scope, privateCreate)
  const enabled = useLayerRead(key, content.key !== null && (options?.enabled ?? true))

  const query = useQuery<AgentModelOption[]>({
    queryKey: key,
    placeholderData: (previousData, previousQuery) => previousQuery !== undefined
      && previousQuery.queryKey.at(-1) === scope
      && previousQuery.queryKey[2] === catalogue ? previousData : undefined,
    queryFn: () => runInAdmittedTeamContent(content, () => apiClient.get<AgentModelOption[]>(
      agentId
        ? `/api/agents/models?agentId=${encodeURIComponent(agentId)}`
        : privateCreate ? '/api/agents/models?scope=private_create' : '/api/agents/models',
    )),
    enabled,
    staleTime: 60_000,
  })
  return { ...query, data: content.key === null ? undefined : query.data }
}

/** Shared with `navigation/prewarm.ts`; see `fetchThreadMessages` for why. */
export const fetchAgentStatus = (
  apiClient: ApiClient,
  agentId: string,
): Promise<AgentStatusResponse> => apiClient.get(`/api/agents/${agentId}/status`)

export const useAgentStatus = (agentId?: string) => {
  const apiClient = useApiClient()
  const key = agentKeys.status(agentId)
  const enabled = useLayerRead(key, Boolean(agentId))
  return useQuery<AgentStatusResponse>({
    placeholderData: keepPreviousData,
    queryKey: key,
    queryFn: () => fetchAgentStatus(apiClient, agentId ?? ''),
    enabled,
  })
}

/** A local agent's server-derived host readiness, never human presence. */
export const useAgentAvailability = (agentId?: string, enabled = true) => {
  const apiClient = useApiClient()
  const content = useTeamContentContext()
  const scope = content.generation
  const key = agentKeys.availability(agentId, scope)
  const active = useLayerRead(key, content.key !== null && Boolean(agentId) && enabled)
  const query = useQuery<AgentAvailabilityProjection>({
    enabled: active,
    // Availability may stay visible through a refetch for this same agent, but
    // must never flash one agent's host readiness on another agent's identity.
    placeholderData: (previousData, previousQuery) => (
      previousQuery !== undefined && previousQuery.queryKey[1] === agentId
        && previousQuery.queryKey.at(-1) === scope ? previousData : undefined
    ),
    queryKey: key,
    queryFn: () => runInAdmittedTeamContent(content, () => apiClient.get(
      `/api/agents/${agentId ?? ''}/availability`,
      AgentAvailabilityProjectionSchema,
    )),
    refetchInterval: 30_000,
  })
  return { ...query, data: content.key === null ? undefined : query.data }
}

export const useAgentActivity = (agentId?: string) => {
  const apiClient = useApiClient()
  const key = agentKeys.activity(agentId)
  const enabled = useLayerRead(key, Boolean(agentId))
  return useQuery<AgentActivityResponse>({
    placeholderData: keepPreviousData,
    queryKey: key,
    queryFn: () => apiClient.get(`/api/agents/${agentId}/activity`),
    enabled,
  })
}

export const useAgentRunFailures = (agentId?: string) => {
  const apiClient = useApiClient()
  const key = agentKeys.runFailures(agentId)
  const enabled = useLayerRead(key, Boolean(agentId))
  return useQuery<AgentRunFailuresResponse>({
    placeholderData: keepPreviousData,
    queryKey: key,
    queryFn: () => apiClient.get(`/api/agents/${agentId}/run-failures`),
    enabled,
  })
}

export const useAgentChildren = (agentId?: string) => {
  const apiClient = useApiClient()
  const key = agentKeys.children(agentId)
  const enabled = useLayerRead(key, Boolean(agentId))
  return useQuery<AgentChild[]>({
    placeholderData: keepPreviousData,
    queryKey: key,
    queryFn: () => apiClient.get(`/api/agents/${agentId}/children`),
    enabled,
  })
}

export const fetchAgentDocuments = (
  apiClient: ApiClient,
  agentId: string,
): Promise<AgentDocumentsResponse> => apiClient.get(`/api/agents/${agentId}/docs`)

export const useAgentDocuments = (agentId?: string) => {
  const apiClient = useApiClient()
  const key = agentKeys.documents(agentId)
  const enabled = useLayerRead(key, Boolean(agentId))
  return useQuery<AgentDocumentsResponse>({
    placeholderData: keepPreviousData,
    queryKey: key,
    queryFn: () => fetchAgentDocuments(apiClient, agentId as string),
    enabled,
  })
}

export type AgentConversationPage = ApiResponse<AgentConversationRecord[]>
export type AgentConversationPages = InfiniteData<AgentConversationPage, string | undefined>

/**
 * A paged, searched conversation browser; `channelId` narrows explicitly to
 * one room, while null keeps every room the caller may read.
 * `search` narrows every page on the server (`?q=`), so it reaches rows no page
 * has loaded; blank is none.
 */
export type AgentConversationRoom = { channelId: string | null; pageSize: number | null; search?: string }

const agentConversationsPath = (
  agentId: string,
  cursor: string | undefined,
  room: AgentConversationRoom | null,
): string => {
  const search = new URLSearchParams()
  if (room?.channelId) search.set('channelId', room.channelId)
  if (room?.pageSize) search.set('limit', String(room.pageSize))
  const text = room?.search?.trim()
  if (text) search.set('q', text)
  if (cursor) search.set('cursor', cursor)
  const suffix = search.size > 0 ? `?${search.toString()}` : ''
  return `/api/agents/${encodeURIComponent(agentId)}/conversations${suffix}`
}

/**
 * The keyset page contract for an agent's conversations, in one place: the
 * rail's column, the agent page's tab and the home column are the same list,
 * so they must not describe it twice.
 */
export const agentConversationsInfiniteQueryOptions = (
  apiClient: ApiClient,
  agentId: string,
  room: AgentConversationRoom | null = null,
) => infiniteQueryOptions<
  AgentConversationPage,
  Error,
  AgentConversationPages,
  QueryKey,
  string | undefined
>({
  getNextPageParam: (lastPage) =>
    lastPage.meta?.hasMore ? lastPage.meta.nextCursor ?? undefined : undefined,
  initialPageParam: undefined as string | undefined,
  queryFn: ({ pageParam }) =>
    apiClient.getPage<AgentConversationRecord[]>(agentConversationsPath(agentId, pageParam, room)),
  queryKey: room
    ? room.channelId
      ? agentKeys.roomConversations(agentId, room.channelId, room.pageSize, room.search?.trim() ?? '')
      : agentKeys.browsedConversations(agentId, room.pageSize, room.search?.trim() ?? '')
    : agentKeys.conversations(agentId),
})

/** Every page fetched so far, in the order the server returned them. */
export const flattenAgentConversationPages = (
  pages: AgentConversationPages | undefined,
): AgentConversationRecord[] => {
  if (!pages) return []
  const byId = new Map<string, AgentConversationRecord>()
  for (const page of pages.pages) {
    for (const conversation of page.data) {
      if (!byId.has(conversation.id)) byId.set(conversation.id, conversation)
    }
  }
  return [...byId.values()]
}

/**
 * The conversations this agent is in that the caller may see.
 *
 * The caller picks the cadence from what it is doing with the answer, exactly
 * as `useThreadBrowserSessions` does: `RAIL_POLL_MS` for a rail dot,
 * `WATCHING_POLL_MS` while the column is open. `placeholderData` is
 * `keepPreviousData` because the key carries an id — switching agents must not
 * blank a list that is about to be replaced. A room's list keeps only its own
 * room's: another room's rows under this room's heading would be a wrong
 * answer, not a stale one, while the same room's rows standing while a search
 * is answered are only the previous answer.
 */
export const useAgentConversations = (
  agentId?: string,
  options: {
    enabled?: boolean
    /**
     * A number, or a function of the rows so far — a list watches closely only
     * while a row is running (`conversationListCadence`).
     */
    refetchInterval?: number | ((conversations: AgentConversationRecord[]) => number)
    /** Narrow the list to one room's conversations (an agent DM's own). */
    room?: AgentConversationRoom | null
  } = {},
) => {
  const apiClient = useApiClient()
  const { refetchInterval } = options
  const room = options.room ?? null
  const read = agentConversationsInfiniteQueryOptions(apiClient, agentId ?? '', room)
  const enabled = useLayerRead(read.queryKey, Boolean(agentId) && (options.enabled ?? true))
  const query = useInfiniteQuery({
    ...read,
    enabled,
    placeholderData: room
      ? (previousData, previousQuery) => (
          previousQuery?.queryKey[1] === agentId && previousQuery?.queryKey[4] === room.channelId
            ? previousData
            : undefined
        )
      : keepPreviousData,
    ...(refetchInterval === undefined
      ? {}
      : {
          refetchInterval: typeof refetchInterval === 'function'
            ? (query: { state: { data?: Parameters<typeof flattenAgentConversationPages>[0] } }) =>
                refetchInterval(flattenAgentConversationPages(query.state.data))
            : refetchInterval,
        }),
  })
  const conversations = useMemo(
    () => flattenAgentConversationPages(query.data),
    [query.data],
  )
  return { ...query, data: conversations }
}

/**
 * How many rows the latest-conversation read asks for: enough that a run of a
 * ticket's or a document's work threads at the top does not hide the last
 * conversation the reader had.
 */
const LATEST_CONVERSATION_PAGE_SIZE = 15

/**
 * The latest conversation held in one agent DM, asked for afresh — where the
 * DM's entry lands when its reader chose "Start with the latest conversation".
 *
 * The DM's own list, newest first, one page of it, under a key of its own
 * (`agentKeys.latestConversation`): the visible lists are infinite queries a
 * reader may have paged deep, and refetching one re-reads every page in turn,
 * which the press would wait for. A ticket's or a document's thread is the
 * agent's work rather than a conversation the reader had, and is passed over.
 * `null` while nothing has been said in the DM: the list leaves empty
 * conversations out.
 */
export const useLatestAgentConversation = () => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()
  return useCallback(async (input: { agentId: string; channelId: string }) => {
    const page = await queryClient.fetchQuery({
      queryFn: () => apiClient.getPage<AgentConversationRecord[]>(agentConversationsPath(
        input.agentId,
        undefined,
        { channelId: input.channelId, pageSize: LATEST_CONVERSATION_PAGE_SIZE },
      )),
      queryKey: agentKeys.latestConversation(input.agentId, input.channelId),
      // Whatever is cached may predate the last message sent elsewhere.
      staleTime: 0,
    })
    return page.data.find((conversation) => !conversation.ticket && !conversation.document) ?? null
  }, [apiClient, queryClient])
}

export const useRunToolCalls = (agentId?: string, runId?: string) => {
  const apiClient = useApiClient()
  const key = agentKeys.runTools(agentId, runId)
  const enabled = useLayerRead(key, Boolean(agentId && runId))
  return useQuery<ToolCallEntry[]>({
    placeholderData: keepPreviousData,
    queryKey: key,
    queryFn: () => apiClient.get(`/api/agents/${agentId}/runs/${runId}/tools`),
    enabled,
  })
}

/** Opening the home rechecks source access; inference cadence belongs to the server. */
export const useAgentConversationSuggestions = (agentId: string, channelId: string) => {
  const apiClient = useApiClient()
  const key = agentKeys.suggestions(agentId, channelId)
  const enabled = useLayerRead(key)
  return useQuery({
    queryKey: key,
    enabled,
    // Private questions from the previous DM must never paint under another agent.
    placeholderData: undefined,
    queryFn: () => apiClient.get(
      `/api/agents/${encodeURIComponent(agentId)}/conversation-suggestions?channelId=${encodeURIComponent(channelId)}`,
      AgentConversationSuggestionsSchema,
    ),
    staleTime: 0,
    gcTime: 0,
    retry: false,
    refetchOnMount: 'always',
    refetchInterval: 60_000,
  })
}

export const useAgentList = (tab: 'mine' | 'shared' | 'built-in') => usePagedList<AgentDirectoryRecord>({
    preferenceKey: 'agents',
  path: '/api/agents', queryKey: agentKeys.all, schema: AgentDirectoryRecordSchema.array(),
  params: { scope: 'all', listTab: tab }, scope: tab,
})
