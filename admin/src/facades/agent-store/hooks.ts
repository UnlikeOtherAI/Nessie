import { keepPreviousData, useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type {
  AgentInstallBody,
  AgentInstallPlan,
  AgentInstallResult,
  AgentListingDetail,
  AgentListingItemsResponse,
  AgentListingItemText,
  AgentModelTier,
  AgentStoreAudienceFilter,
  AgentStoreCategory,
  AgentStoreListResponse,
  AgentStoreOrigin,
} from '@nessie/schemas'
import type { ApiClient } from '../../lib/api-client'

/**
 * What the add dialog posts. The agent starts on one of the organisation's
 * tiers or on one of the installer's own models — never on a model named
 * directly.
 */
export type AgentInstallRequest = Omit<AgentInstallBody, 'model' | 'modelSubscriptionId' | 'provider'> & (
  | { modelTier: AgentModelTier }
  | { model: string; modelSubscriptionId: string | null; provider: string }
)
import { useApiClient } from '../../providers/ApiClientProvider'
import { agentKeys } from '../agents/keys'
import { agentStoreKeys } from './keys'

/**
 * Domain facade for the Agent Store's catalogue (`/api/agent-store`): what a
 * person browses, reads and adds. Publishing is in `publish-hooks.ts`, review
 * in `review-hooks.ts`.
 *
 * The same discipline as the app catalogue's facade: every narrowing goes to
 * the server, every count on screen is one of the server's, and a page of
 * results is carried together with the request it answers.
 */

export type AgentStoreListFilters = {
  audience: AgentStoreAudienceFilter
  category?: AgentStoreCategory
  offset?: number
  query?: string
}

const buildSearch = (filters: AgentStoreListFilters): string => {
  const params = new URLSearchParams()
  if (filters.query) params.set('query', filters.query)
  if (filters.category) params.set('category', filters.category)
  if (filters.audience !== 'all') params.set('audience', filters.audience)
  if (filters.offset) params.set('offset', String(filters.offset))
  const query = params.toString()
  return query ? `?${query}` : ''
}

/** Normalised so two spellings of the same request share one cache entry. */
const normalise = (filters: AgentStoreListFilters): AgentStoreListFilters => ({
  audience: filters.audience,
  category: filters.category,
  offset: filters.offset,
  query: filters.query?.trim() ?? '',
})

/**
 * A page of the store **together with the request it answers** — while the
 * next request is in flight the previous cards stay painted, so every sentence
 * on screen reads from `applied`, never from what the search box now holds.
 */
export type AgentStorePage = {
  applied: AgentStoreListFilters
  response: AgentStoreListResponse
}

export const useAgentStoreListings = (filters: AgentStoreListFilters, enabled = true) => {
  const apiClient = useApiClient()
  const applied = normalise(filters)
  const search = buildSearch(applied)

  return useQuery<AgentStorePage>({
    enabled,
    // Without this the shelf blanks between keystrokes, which reads as "no
    // results" for a moment on every letter.
    placeholderData: (previous) => previous,
    queryKey: agentStoreKeys.list(applied),
    queryFn: async () => ({
      applied,
      response: await apiClient.get<AgentStoreListResponse>(`/api/agent-store/listings${search}`),
    }),
  })
}

/** The rest of one category's shelf, a page at a time. The server owns the page size. */
export const useAgentStoreShelfPages = (input: {
  audience: AgentStoreAudienceFilter
  category: AgentStoreCategory
  enabled: boolean
}) => {
  const apiClient = useApiClient()

  return useInfiniteQuery({
    enabled: input.enabled,
    initialPageParam: 0,
    queryKey: agentStoreKeys.shelf(input.category, input.audience),
    queryFn: ({ pageParam }): Promise<AgentStoreListResponse> =>
      apiClient.get<AgentStoreListResponse>(
        `/api/agent-store/listings${buildSearch({
          audience: input.audience,
          category: input.category,
          offset: pageParam,
        })}`,
      ),
    getNextPageParam: (lastPage: AgentStoreListResponse, allPages: AgentStoreListResponse[]) => {
      const loaded = allPages.reduce((sum, page) => sum + page.listings.length, 0)
      const total = lastPage.categories.find((entry) => entry.category === input.category)?.count ?? 0
      // A page that came back empty ends the walk even if the count disagrees,
      // so a listing withdrawn mid-scroll cannot spin the loader forever.
      return lastPage.listings.length > 0 && loaded < total ? loaded : undefined
    },
  })
}

/**
 * The ranked search matches after the first page, a page at a time, once
 * somebody asks for them. `from` is how many the first page showed; `total`
 * is the server's match count.
 */
export const useAgentStoreSearchPages = (input: {
  audience: AgentStoreAudienceFilter
  category?: AgentStoreCategory
  enabled: boolean
  from: number
  query: string
  total: number
}) => {
  const apiClient = useApiClient()

  return useInfiniteQuery({
    enabled: input.enabled,
    initialPageParam: input.from,
    queryKey: agentStoreKeys.searchPages(input.query, input.audience, input.category ?? null),
    queryFn: ({ pageParam }): Promise<AgentStoreListResponse> =>
      apiClient.get<AgentStoreListResponse>(`/api/agent-store/listings${buildSearch({
        audience: input.audience, category: input.category, offset: pageParam, query: input.query,
      })}`),
    getNextPageParam: (lastPage: AgentStoreListResponse, allPages: AgentStoreListResponse[]) => {
      const loaded = input.from + allPages.reduce((sum, page) => sum + page.listings.length, 0)
      return lastPage.listings.length > 0 && loaded < input.total ? loaded : undefined
    },
  })
}

/** Shared with `navigation/prewarm.ts`. */
export const fetchAgentListing = (apiClient: ApiClient, slug: string): Promise<AgentListingDetail> =>
  apiClient.get(`/api/agent-store/listings/${encodeURIComponent(slug)}`)

export const useAgentListing = (slug: string | undefined) => {
  const apiClient = useApiClient()

  return useQuery<AgentListingDetail>({
    enabled: Boolean(slug),
    placeholderData: keepPreviousData,
    queryKey: agentStoreKeys.detail(slug),
    queryFn: () => fetchAgentListing(apiClient, slug ?? ''),
  })
}

export const useAgentListingItems = (slug: string | undefined, enabled = true) => {
  const apiClient = useApiClient()

  return useQuery<AgentListingItemsResponse>({
    enabled: enabled && Boolean(slug),
    placeholderData: keepPreviousData,
    queryKey: agentStoreKeys.items(slug),
    queryFn: () => apiClient.get(`/api/agent-store/listings/${encodeURIComponent(slug ?? '')}/items`),
  })
}

/** One item's text, fetched when its row is opened. Published text never changes, so it never goes stale. */
export const useAgentListingItemText = (slug: string | undefined, itemId: string | undefined) => {
  const apiClient = useApiClient()

  return useQuery<AgentListingItemText>({
    enabled: Boolean(slug) && Boolean(itemId),
    placeholderData: keepPreviousData,
    queryKey: agentStoreKeys.itemText(slug, itemId),
    queryFn: () =>
      apiClient.get(
        `/api/agent-store/listings/${encodeURIComponent(slug ?? '')}/items/${encodeURIComponent(itemId ?? '')}`,
      ),
    staleTime: Number.POSITIVE_INFINITY,
  })
}

/** What adding this listing to the selected team would look like. Read when the dialog opens. */
export const useAgentInstallPlan = (slug: string | undefined, enabled: boolean) => {
  const apiClient = useApiClient()

  return useQuery<AgentInstallPlan>({
    enabled: enabled && Boolean(slug),
    placeholderData: keepPreviousData,
    queryKey: agentStoreKeys.installPlan(slug),
    queryFn: () => apiClient.get(`/api/agent-store/listings/${encodeURIComponent(slug ?? '')}/install-plan`),
  })
}

export const useInstallAgentListing = (slug: string) => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: (body: AgentInstallRequest) =>
      apiClient.post<AgentInstallResult>(`/api/agent-store/listings/${encodeURIComponent(slug)}/install`, body),
    onSuccess: async () => {
      // The store's "In this team" marks and the agents list both changed.
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: agentStoreKeys.all }),
        queryClient.invalidateQueries({ queryKey: agentKeys.all }),
      ])
    },
  })
}

/** Files the learned memories that were not loaded when the agent was added. */
export const useLoadLearnedMemories = (agentId: string) => {
  const apiClient = useApiClient()
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: () =>
      apiClient.post<AgentStoreOrigin>(`/api/agents/${encodeURIComponent(agentId)}/store/load-learned`, {}),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: agentStoreKeys.publication(agentId) }),
  })
}
