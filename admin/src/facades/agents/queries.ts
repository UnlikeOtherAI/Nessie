import { useShellQuerySubscription, useShellReadPolicy } from '../realtime/shell-read-policy'
import { z } from 'zod'
import { useCallback, useMemo } from 'react'
import { ApiClientError } from '@nessie/client-core'
import { AgentAttentionResponseSchema, AgentAvailabilityProjectionSchema, AgentCatalogueRecordSchema, AgentRecordSchema, AgentConversationSuggestionsSchema } from '@nessie/schemas'
import {
  infiniteQueryOptions,
  queryOptions,
  keepPreviousData,
  useInfiniteQuery,
  useQuery,
  useQueryClient,
  type InfiniteData,
  type QueryKey,
} from '@tanstack/react-query'
import type {
  AgentAttentionResponse,
  AgentCatalogueRecord,
  AgentModelOption,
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
import type { AgentRecord, ApiClient } from '../../lib/api-client'
import { agentKeys } from './keys'
import { fetchAgentPage } from './page-cache'
import { useCompositeRefusalSubscription } from '../composite-cache'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useTeamContentContext } from '../../providers/useTeamContentContext'
import { type TeamContentContext, runInAdmittedTeamContent } from '../../lib/team-content-context'

export type AgentListScope = 'all' | 'visible'

export type PausedPrivateAgentCount = { count: number }

/** The default endpoint's rows: neither the Personal Assistant nor the managed system tier. */
const isSystemTier = (agent: AgentCatalogueRecord) =>
  agent.systemManaged === true || agent.agentKind === 'personal_assistant'
const visibleAgents = (rows: AgentCatalogueRecord[]) => rows.filter((agent) => !isSystemTier(agent))

/**
 * The agents the caller is entitled to see, read once. `?scope=all` is the
 * default list plus the read-only system tier (the Personal Assistant and the
 * `systemManaged` agents), so `visible` — what pickers, bindings and policy
 * surfaces read — is that same cached answer without the system tier, not a
 * second request for it. Every page used to ask for both.
 */
export const useAgents = (options?: { enabled?: boolean; scope?: AgentListScope }) => {
  const apiClient = useApiClient()
  const scope = options?.scope ?? 'visible'

  return useQuery<AgentCatalogueRecord[], Error, AgentCatalogueRecord[]>({
    queryKey: agentKeys.allScopes,
    queryFn: () => apiClient.get('/api/agents?scope=all', AgentCatalogueRecordSchema.array()),
    ...(scope === 'visible' ? { select: visibleAgents } : {}),
    enabled: options?.enabled ?? true,
  })
}

/** A receipt cannot be confused with a record already cached by a mutation or event. */
export const agentPageQueryOptions = (apiClient: ApiClient, content: TeamContentContext, agentId?: string) =>
  queryOptions<boolean>({
    queryKey: agentKeys.page(agentId, content.generation),
    queryFn: ({ client }) => {
      if (client.getQueryData(agentKeys.page(agentId, content.generation))) return Promise.resolve(true)
      return runInAdmittedTeamContent(content, () =>
        fetchAgentPage(apiClient, client, agentId ?? '', content.generation))
    },
    enabled: content.key !== null && Boolean(agentId), staleTime: Infinity,
    refetchInterval: query => query.state.status === 'error'
      && !(query.state.error instanceof ApiClientError && query.state.error.status === 404) ? 15_000 : false,
  })

/** Individual record reads remain the refresh owner after the page has seeded them. */
export const agentDetailQueryOptions = (apiClient: ApiClient, content: TeamContentContext, agentId?: string) =>
  queryOptions<AgentRecord>({
    queryKey: agentKeys.detail(agentId, content.generation),
    queryFn: () => runInAdmittedTeamContent(content, () => apiClient.get(
      `/api/agents/${encodeURIComponent(agentId ?? '')}`, AgentRecordSchema)),
    enabled: content.key !== null && Boolean(agentId), staleTime: Infinity,
  })

/** Bootstrap once before any per-agent observer mounts; mutations keep their existing keys. */
export const useAgentDetail = (agentId?: string) => {
  const apiClient = useApiClient()
  const content = useTeamContentContext()
  const bootstrap = useQuery(agentPageQueryOptions(apiClient, content, agentId))
  const record = useQuery({ ...agentDetailQueryOptions(apiClient, content, agentId),
    enabled: content.key !== null && Boolean(agentId) && bootstrap.isSuccess })
  return { ...record,
    data: content.key === null || !bootstrap.isSuccess ? undefined : record.data,
    isError: bootstrap.isError || record.isError,
    isPending: bootstrap.isPending || record.isPending,
    isLoading: bootstrap.isLoading || (bootstrap.isSuccess && record.isLoading),
    error: bootstrap.error ?? record.error,
    refetch: bootstrap.isError ? bootstrap.refetch : record.refetch,
  }
}

/**
 * The agents a channel can hold: the ordinary list, plus the app-provided
 * shared agents (the Agent Designer, the Librarian) that `bindAgentToChannel`
 * now places like any other.
 *
 * `GET /api/agents` omits every `systemManaged` row, so the members popup, the
 * channel roster and the @mention typeahead were all structurally blind to a
 * global agent — the same defect class as the address book. `?scope=all` is the
 * superset, and the identity directory already holds that exact query, so this
 * costs no extra request.
 *
 * The filter is `surfacePolicy`, which is precisely this question in the
 * record: `dm_only` is the Personal Assistant (added through its own presence
 * control) and an external-agent product (added by its integration), which are
 * exactly the two agents `isChannelBindableAgent` refuses on the server. One
 * sentence, both sides.
 */
export const useChannelPlaceableAgents = () => {
  const visible = useAgents()
  const allScopes = useAgents({ scope: 'all' })

  const data = useMemo(() => {
    const rows = visible.data ?? []
    if (!allScopes.data) return rows
    const known = new Set(rows.map((agent) => agent.id))
    return [
      ...rows,
      ...allScopes.data.filter((agent) =>
        !known.has(agent.id)
        && agent.systemManaged === true
        && agent.surfacePolicy !== 'dm_only'),
    ]
  }, [allScopes.data, visible.data])

  // Only the ordinary list decides pending/error: the system tier is additive,
  // so a failed `scope=all` read must degrade to today's list rather than blank
  // a channel roster that has nothing to do with global agents.
  //
  // `systemAgentsPending` is the one question the tier still has to answer on
  // its own: a global agent's home DM is bound to that agent alone, so until
  // this read lands the conversation has no agent at all. A caller that
  // decides from the agent — which conversation sections exist — waits on it;
  // a failed read settles it (`isPending` is false on error) and degrades.
  return {
    data,
    isError: visible.isError,
    isPending: visible.isPending,
    systemAgentsPending: allScopes.isPending,
  }
}

/** Owner-only aggregate for the Members tree; it never fetches private rows. */
export const usePausedPrivateAgentCount = (enabled: boolean) => {
  const apiClient = useApiClient()

  return useQuery<PausedPrivateAgentCount>({
    enabled,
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

  const query = useQuery<AgentModelOption[]>({
    queryKey: agentKeys.modelOptions(agentId, scope, privateCreate),
    placeholderData: (previousData, previousQuery) => previousQuery !== undefined
      && previousQuery.queryKey.at(-1) === scope
      && previousQuery.queryKey[2] === catalogue ? previousData : undefined,
    queryFn: () => runInAdmittedTeamContent(content, () => apiClient.get<AgentModelOption[]>(
      agentId
        ? `/api/agents/models?agentId=${encodeURIComponent(agentId)}`
        : privateCreate ? '/api/agents/models?scope=private_create' : '/api/agents/models',
    )),
    enabled: content.key !== null && (options?.enabled ?? true),
    staleTime: 60_000,
  })
  return { ...query, data: content.key === null ? undefined : query.data }
}

/** Shared with `navigation/prewarm.ts`; see `fetchThreadMessages` for why. */
export const fetchAgentStatus = (
  apiClient: ApiClient,
  agentId: string,
): Promise<AgentStatusResponse> => apiClient.get(`/api/agents/${agentId}/status`)

export const useAgentStatus = (agentId?: string, refresh = true) => {
  const apiClient = useApiClient()

  const cache = useQueryClient()
  const key = agentKeys.status(agentId)
  const subscribed = useCompositeRefusalSubscription(cache, key, Boolean(agentId))
  return useQuery<AgentStatusResponse>({
    placeholderData: keepPreviousData,
    queryKey: agentKeys.status(agentId),
    queryFn: () => fetchAgentStatus(apiClient, agentId ?? ''),
    enabled: Boolean(agentId) && refresh, subscribed,
    staleTime: Infinity, retryOnMount: false,
  })
}

/** A local agent's server-derived host readiness, never human presence. */
export const useAgentAvailability = (agentId?: string, enabled = true, poll = true) => {
  const apiClient = useApiClient()
  const content = useTeamContentContext()
  const scope = content.generation
  const cache = useQueryClient()
  const subscribed = useCompositeRefusalSubscription(cache, agentKeys.availability(agentId, scope), enabled)

  const query = useQuery<AgentAvailabilityProjection>({
    enabled: content.key !== null && Boolean(agentId) && enabled && poll, subscribed,
    // Availability may stay visible through a refetch for this same agent, but
    // must never flash one agent's host readiness on another agent's identity.
    placeholderData: (previousData, previousQuery) => (
      previousQuery !== undefined && previousQuery.queryKey[1] === agentId
        && previousQuery.queryKey.at(-1) === scope ? previousData : undefined
    ),
    queryKey: agentKeys.availability(agentId, scope),
    queryFn: () => runInAdmittedTeamContent(content, () => apiClient.get(
      `/api/agents/${agentId ?? ''}/availability`,
      AgentAvailabilityProjectionSchema,
    )),
    refetchInterval: poll ? 30_000 : false,
    staleTime: Infinity, retryOnMount: false,
  })
  return { ...query, data: content.key === null ? undefined : query.data }
}

const AvailabilityPageSchema = z.record(z.string().uuid(), AgentAvailabilityProjectionSchema)

/**
 * The availability of a page of agents in one read, polled like the one-agent
 * read. An agent the reader cannot reach is simply absent from the answer.
 */
export const useAgentAvailabilities = (agentIds: readonly string[]) => {
  const apiClient = useApiClient()
  const content = useTeamContentContext()
  const scope = content.generation
  const ids = [...new Set(agentIds)].sort()
  const query = useQuery<Record<string, AgentAvailabilityProjection>>({
    enabled: content.key !== null && ids.length > 0,
    // Keyed by agent inside the answer, so the previous page never paints on another agent.
    placeholderData: (previousData, previousQuery) => (
      previousQuery !== undefined && previousQuery.queryKey[2] === scope ? previousData : undefined
    ),
    queryKey: agentKeys.availabilityPage(ids, scope),
    queryFn: () => runInAdmittedTeamContent(content, () => apiClient.get(
      `/api/agents/availability?ids=${ids.map(encodeURIComponent).join(',')}`, AvailabilityPageSchema,
    )),
    refetchInterval: 30_000,
  })
  return { ...query, data: content.key === null ? undefined : query.data }
}

export const useAgentActivity = (agentId?: string) => {
  const apiClient = useApiClient()

  return useQuery<AgentActivityResponse>({
    placeholderData: keepPreviousData,
    queryKey: agentKeys.activity(agentId),
    queryFn: () => apiClient.get(`/api/agents/${agentId}/activity`),
    enabled: Boolean(agentId),
  })
}

/** What on this agent somebody has to act on, in one read (its About tab). */
export const useAgentAttention = (agentId?: string) => {
  const apiClient = useApiClient()

  const cache = useQueryClient()
  const key = agentKeys.attention(agentId)
  const subscribed = useCompositeRefusalSubscription(cache, key, Boolean(agentId))
  return useQuery<AgentAttentionResponse>({
    placeholderData: keepPreviousData,
    queryKey: agentKeys.attention(agentId),
    queryFn: () => apiClient.get(`/api/agents/${agentId}/attention`, AgentAttentionResponseSchema),
    enabled: Boolean(agentId), subscribed,
    staleTime: Infinity, retryOnMount: false,
  })
}

export const useAgentRunFailures = (agentId?: string) => {
  const apiClient = useApiClient()

  return useQuery<AgentRunFailuresResponse>({
    placeholderData: keepPreviousData,
    queryKey: agentKeys.runFailures(agentId),
    queryFn: () => apiClient.get(`/api/agents/${agentId}/run-failures`),
    enabled: Boolean(agentId),
  })
}

export const useAgentChildren = (agentId?: string) => {
  const apiClient = useApiClient()

  return useQuery<AgentChild[]>({
    placeholderData: keepPreviousData,
    queryKey: agentKeys.children(agentId),
    queryFn: () => apiClient.get(`/api/agents/${agentId}/children`),
    enabled: Boolean(agentId),
  })
}

export const fetchAgentDocuments = (
  apiClient: ApiClient,
  agentId: string,
): Promise<AgentDocumentsResponse> => apiClient.get(`/api/agents/${agentId}/docs`)

export const useAgentDocuments = (agentId?: string) => {
  const apiClient = useApiClient()

  const cache = useQueryClient()
  const key = agentKeys.documents(agentId)
  const subscribed = useCompositeRefusalSubscription(cache, key, Boolean(agentId))
  return useQuery<AgentDocumentsResponse>({
    placeholderData: keepPreviousData,
    queryKey: agentKeys.documents(agentId),
    queryFn: () => fetchAgentDocuments(apiClient, agentId as string),
    enabled: Boolean(agentId), subscribed,
    staleTime: Infinity, retryOnMount: false,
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

  const query = useInfiniteQuery({
    ...agentConversationsInfiniteQueryOptions(apiClient, agentId ?? '', room),
    enabled: Boolean(agentId) && (options.enabled ?? true),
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

  return useQuery<ToolCallEntry[]>({
    placeholderData: keepPreviousData,
    queryKey: agentKeys.runTools(agentId, runId),
    queryFn: () => apiClient.get(`/api/agents/${agentId}/runs/${runId}/tools`),
    enabled: Boolean(agentId && runId),
  })
}

/**
 * One landing's observers share a read for this long; after it the cached
 * answer is gone too, so a later opening still rechecks source access before
 * anything paints.
 */
export const CONVERSATION_SUGGESTIONS_REUSE_MS = 10_000

/** Opening the home rechecks source access; inference cadence belongs to the server. */
export const useAgentConversationSuggestions = (agentId: string, channelId: string) => {
  const apiClient = useApiClient()
  return useQuery({
    queryKey: agentKeys.suggestions(agentId, channelId),
    // Private questions from the previous DM must never paint under another agent.
    placeholderData: undefined,
    queryFn: () => apiClient.get(
      `/api/agents/${encodeURIComponent(agentId)}/conversation-suggestions?channelId=${encodeURIComponent(channelId)}`,
      AgentConversationSuggestionsSchema,
    ),
    staleTime: CONVERSATION_SUGGESTIONS_REUSE_MS,
    gcTime: CONVERSATION_SUGGESTIONS_REUSE_MS,
    retry: false,
    // While the worker makes fresh questions the server says so, and the home
    // looks again within seconds rather than at its ordinary minute.
    refetchInterval: (query) => (query.state.data?.refreshing ? 3_000 : 60_000),
  })
}

/** Tombstones are identity-only and never enter an agent picker. */
export const useRetiredAgentIds = () => {
  const policy = useShellReadPolicy()
  const api = useApiClient()
  const content = useTeamContentContext()
  return useQuery<string[]>({
    ...useShellQuerySubscription(agentKeys.retired(content.generation)),
    queryKey: agentKeys.retired(content.generation),
    queryFn: () => runInAdmittedTeamContent(content, () => api.get('/api/agents/retired-identities', z.string().uuid().array())),
    enabled: content.key !== null && policy.directoryEnabled,
  })
}
