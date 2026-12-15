import { useInfiniteQuery } from '@tanstack/react-query'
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
import { withQueryParams } from '../../lib/url'
import { useApiClient } from '../../providers/ApiClientProvider'
import { agentKeys } from '../agents/keys'
import { useApiMutation, useApiQuery } from '../shared/api-hooks'
import { useCataloguePage, type CataloguePageResult } from '../shared/catalogue-hooks'
import { fetchAgentListing } from './fetchers'
import { agentStoreKeys } from './keys'

export { fetchAgentListing }

export type AgentInstallRequest = Omit<AgentInstallBody, 'model' | 'modelSubscriptionId' | 'provider'> & (
  | { modelTier: AgentModelTier }
  | { model: string; modelSubscriptionId: string | null; provider: string }
)

export type AgentStoreListFilters = {
  audience: AgentStoreAudienceFilter
  category?: AgentStoreCategory
  offset?: number
  query?: string
}

const listingsPath = (filters: AgentStoreListFilters): string =>
  withQueryParams('/api/v1/agents/agent-store/listings', {
    query: filters.query,
    category: filters.category,
    audience: filters.audience !== 'all' ? filters.audience : undefined,
    offset: filters.offset || undefined,
  })

const normalise = (filters: AgentStoreListFilters): AgentStoreListFilters => ({
  audience: filters.audience,
  category: filters.category,
  offset: filters.offset,
  query: filters.query?.trim() ?? '',
})

export type AgentStorePage = CataloguePageResult<AgentStoreListFilters, AgentStoreListResponse>

export const useAgentStoreListings = (filters: AgentStoreListFilters, enabled = true) =>
  useCataloguePage<AgentStoreListFilters, AgentStoreListResponse>({
    buildPath: listingsPath,
    enabled,
    filters,
    normalise,
    queryKey: agentStoreKeys.list,
  })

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
        listingsPath({ audience: input.audience, category: input.category, offset: pageParam }),
      ),
    getNextPageParam: (lastPage: AgentStoreListResponse, allPages: AgentStoreListResponse[]) => {
      const loaded = allPages.reduce((sum, page) => sum + page.listings.length, 0)
      const total = lastPage.categories.find((entry) => entry.category === input.category)?.count ?? 0
      return lastPage.listings.length > 0 && loaded < total ? loaded : undefined
    },
  })
}

export const useAgentListing = (slug: string | undefined) =>
  useApiQuery<AgentListingDetail>({
    enabled: Boolean(slug),
    keepPrevious: true,
    queryFn: (apiClient) => fetchAgentListing(apiClient, slug ?? ''),
    queryKey: agentStoreKeys.detail(slug),
  })

export const useAgentListingItems = (slug: string | undefined, enabled = true) =>
  useApiQuery<AgentListingItemsResponse>({
    enabled: enabled && Boolean(slug),
    keepPrevious: true,
    path: `/api/v1/agents/agent-store/listings/${encodeURIComponent(slug ?? '')}/items`,
    queryKey: agentStoreKeys.items(slug),
  })

/** Published item text never changes, so it never goes stale. */
export const useAgentListingItemText = (slug: string | undefined, itemId: string | undefined) =>
  useApiQuery<AgentListingItemText>({
    enabled: Boolean(slug) && Boolean(itemId),
    keepPrevious: true,
    path: `/api/v1/agents/agent-store/listings/${encodeURIComponent(slug ?? '')}/items/${encodeURIComponent(itemId ?? '')}`,
    queryKey: agentStoreKeys.itemText(slug, itemId),
    staleTime: Number.POSITIVE_INFINITY,
  })

export const useAgentInstallPlan = (slug: string | undefined, enabled: boolean) =>
  useApiQuery<AgentInstallPlan>({
    enabled: enabled && Boolean(slug),
    keepPrevious: true,
    path: `/api/v1/agents/agent-store/listings/${encodeURIComponent(slug ?? '')}/install-plan`,
    queryKey: agentStoreKeys.installPlan(slug),
  })

export const useInstallAgentListing = (slug: string) =>
  useApiMutation({
    waitForInvalidation: true,
    invalidate: [agentStoreKeys.all, agentKeys.all],
    mutationFn: (api, body: AgentInstallRequest) =>
      api.post<AgentInstallResult>(`/api/v1/agents/agent-store/listings/${encodeURIComponent(slug)}/install`, body),
  })

/** Files the learned memories that were not loaded when the agent was added. */
export const useLoadLearnedMemories = (agentId: string) =>
  useApiMutation({
    waitForInvalidation: true,
    invalidate: [agentStoreKeys.publication(agentId)],
    mutationFn: (api) =>
      api.post<AgentStoreOrigin>(`/api/v1/agents/${encodeURIComponent(agentId)}/store/load-learned`, {}),
  })
