import { useCompositeRefusalSubscription } from '../composite-cache'
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type {
  AgentStoreDraftBody,
  AgentStoreDraftResult,
  AgentStoreInventory,
  AgentStoreItemPatch,
  AgentStoreMineRow,
  AgentStorePublication,
  AgentStorePublishableAgentsResponse,
  AgentStorePublishResult,
  AgentStoreVersionDetail,
  AgentStoreVersionItemDetail,
  AgentStoreVersionPatch,
} from '@nessie/schemas'
import { AgentStoreMineRowSchema } from '@nessie/schemas'
import { useApiClient } from '../../providers/ApiClientProvider'
import { agentStoreKeys } from './keys'
import { usePagedList } from '../pagination/usePagedList'

/**
 * Publishing an agent to the store: what could travel, the prepared version a
 * publisher reads and corrects, and the press that lists it or sends it for
 * review (docs/plans/2026-10-05-agent-store/04-ui.md §4).
 */

const agentPath = (agentId: string | undefined): string => `/api/agents/${encodeURIComponent(agentId ?? '')}`
const versionPath = (versionId: string | undefined): string =>
  `/api/agent-store/versions/${encodeURIComponent(versionId ?? '')}`

/** One agent's place in the store: whether it can be published, by this person, and what is open. */
export const useAgentStorePublication = (agentId: string | undefined, enabled = true) => {
  const apiClient = useApiClient()

  const cache = useQueryClient()
  const subscribed = useCompositeRefusalSubscription(cache, agentStoreKeys.publication(agentId),
    enabled && Boolean(agentId))
  return useQuery<AgentStorePublication>({
    enabled: subscribed && enabled && Boolean(agentId),
    placeholderData: keepPreviousData, staleTime: Infinity, retryOnMount: false,
    queryKey: agentStoreKeys.publication(agentId),
    queryFn: () => apiClient.get(`${agentPath(agentId)}/store`),
  })
}

export const useAgentStoreInventory = (agentId: string | undefined, enabled: boolean) => {
  const apiClient = useApiClient()

  return useQuery<AgentStoreInventory>({
    enabled: enabled && Boolean(agentId),
    placeholderData: keepPreviousData,
    queryKey: agentStoreKeys.inventory(agentId),
    queryFn: () => apiClient.get(`${agentPath(agentId)}/store/inventory`),
  })
}

/** The agents this person may edit, for the picker behind "Publish an agent". Read when it opens. */
/** How many agents the publish picker shows at once; its search narrows the rest in the database. */
export const PUBLISH_PICKER_PAGE_SIZE = 25

/** The picker's first page of agents, searched in the database, with the total that match. */
export const usePublishableAgents = (enabled: boolean, query: string) => {
  const apiClient = useApiClient()
  const q = query.trim()
  const search = new URLSearchParams({ limit: String(PUBLISH_PICKER_PAGE_SIZE), ...(q ? { q } : {}) })

  return useQuery<AgentStorePublishableAgentsResponse>({
    enabled,
    // The rows stay painted between keystrokes rather than blanking the dialog.
    placeholderData: keepPreviousData,
    queryKey: agentStoreKeys.publishableAgentsSearch(q),
    queryFn: () => apiClient.get(`/api/agent-store/publishable-agents?${search.toString()}`),
  })
}

/**
 * Yours, a page at a time, under the standard footer. The server pages
 * forwards over what this person could manage and decides each row on the
 * page, so a page can be short (`trail`).
 */
export const useMyAgentListings = () => usePagedList<AgentStoreMineRow>({
  backward: 'trail',
  path: '/api/agent-store/mine',
  preferenceKey: 'agent-store-mine',
  queryKey: agentStoreKeys.mine,
  schema: AgentStoreMineRowSchema.array(),
})

/** How often step 2 re-reads a version while anything in it is being prepared or checked. */
export const AGENT_STORE_PREPARING_POLL_MS = 2_000

export const isAgentStoreVersionBusy = (version: AgentStoreVersionDetail | undefined): boolean =>
  version !== undefined
  && (version.status === 'preparing'
    || version.items.some((item) => item.state === 'pending' || item.state === 'checking'))

/**
 * A version as its managers see it. It polls while the worker is preparing or
 * re-checking, and not otherwise — there is no realtime kind for the store.
 */
export const useAgentStoreVersion = (versionId: string | undefined) => {
  const apiClient = useApiClient()

  return useQuery<AgentStoreVersionDetail>({
    enabled: Boolean(versionId),
    placeholderData: keepPreviousData,
    queryKey: agentStoreKeys.version(versionId),
    queryFn: () => apiClient.get(versionPath(versionId)),
    refetchInterval: (query) =>
      isAgentStoreVersionBusy(query.state.data) ? AGENT_STORE_PREPARING_POLL_MS : false,
  })
}

/**
 * One item with its text, its original and its findings' reasons. `revision`
 * is the item's digest state as the version read reports it, so an item that
 * was re-checked is re-read.
 */
export const useAgentStoreVersionItem = (
  versionId: string | undefined,
  itemId: string | undefined,
  revision: string,
) => {
  const apiClient = useApiClient()

  return useQuery<AgentStoreVersionItemDetail>({
    enabled: Boolean(versionId) && Boolean(itemId),
    placeholderData: keepPreviousData,
    queryKey: agentStoreKeys.versionItem(versionId, itemId, revision),
    queryFn: () => apiClient.get(`${versionPath(versionId)}/items/${encodeURIComponent(itemId ?? '')}`),
  })
}

export const useCreateAgentStoreDraft = (agentId: string) => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: (body: AgentStoreDraftBody) =>
      apiClient.post<AgentStoreDraftResult>(`${agentPath(agentId)}/store/versions`, body),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: agentStoreKeys.all }),
  })
}

/** Every write to an open version: one hook, so each refreshes the same reads. */
export const useAgentStoreVersionActions = (versionId: string) => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()
  const refreshVersion = async (): Promise<void> => {
    await queryClient.invalidateQueries({ queryKey: agentStoreKeys.version(versionId) })
  }
  const refreshItem = async (itemId: string): Promise<void> => {
    await Promise.all([
      refreshVersion(),
      // The prefix reaches every revision of the item's read.
      queryClient.invalidateQueries({ queryKey: agentStoreKeys.versionItem(versionId, itemId).slice(0, 4) }),
    ])
  }
  const refreshStore = async (): Promise<void> => {
    await queryClient.invalidateQueries({ queryKey: agentStoreKeys.all })
  }

  const patchVersion = useMutation({
    mutationFn: (body: AgentStoreVersionPatch) => apiClient.patch(versionPath(versionId), body),
    onSuccess: refreshVersion,
  })
  const patchItem = useMutation({
    mutationFn: (input: { itemId: string; patch: AgentStoreItemPatch }) =>
      apiClient.patch(`${versionPath(versionId)}/items/${encodeURIComponent(input.itemId)}`, input.patch),
    onSuccess: (_result, input) => refreshItem(input.itemId),
  })
  const decideFinding = useMutation({
    mutationFn: (input: { findingId: string; itemId: string; keep: boolean }) =>
      apiClient.put(
        `${versionPath(versionId)}/findings/${encodeURIComponent(input.findingId)}/decision`,
        { keep: input.keep },
      ),
    onSuccess: (_result, input) => refreshItem(input.itemId),
  })
  const prepareAgain = useMutation({
    mutationFn: () => apiClient.post(`${versionPath(versionId)}/prepare`, {}),
    onSuccess: refreshVersion,
  })
  const publish = useMutation({
    mutationFn: () => apiClient.post<AgentStorePublishResult>(`${versionPath(versionId)}/publish`, {}),
    onSuccess: refreshStore,
  })
  const takeBack = useMutation({
    mutationFn: () => apiClient.post(`${versionPath(versionId)}/take-back`, {}),
    onSuccess: refreshStore,
  })
  const discard = useMutation({
    mutationFn: () => apiClient.delete(versionPath(versionId)),
    onSuccess: refreshStore,
  })

  return { decideFinding, discard, patchItem, patchVersion, prepareAgain, publish, takeBack }
}

export const useWithdrawAgentListing = (slug: string) => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: () => apiClient.post(`/api/agent-store/listings/${encodeURIComponent(slug)}/withdraw`, {}),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: agentStoreKeys.all }),
  })
}

export const useRemoveAgentListing = (slug: string) => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: (reason: string) =>
      apiClient.post(`/api/agent-store/listings/${encodeURIComponent(slug)}/remove`, { reason }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: agentStoreKeys.all }),
  })
}
