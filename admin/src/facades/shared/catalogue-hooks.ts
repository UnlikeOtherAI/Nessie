import { keepPreviousData, useInfiniteQuery, useQuery, type QueryKey } from '@tanstack/react-query'
import { useApiClient } from '../../providers/ApiClientProvider'

export type CataloguePageResult<TFilters, TResponse> = {
  applied: TFilters
  response: TResponse
}

export type CataloguePageConfig<TFilters, TResponse> = {
  buildPath: (applied: TFilters) => string
  enabled?: boolean
  filters: TFilters
  normalise: (filters: TFilters) => TFilters
  queryKey: (applied: TFilters) => QueryKey
}

/**
 * Paginated catalogue read pairing each response with the normalised request
 * (`applied`) it answers so narration and empty states stay truthful while
 * `keepPreviousData` holds the previous cards painted during a refetch.
 */
export const useCataloguePage = <TFilters, TResponse>({
  buildPath,
  enabled = true,
  filters,
  normalise,
  queryKey,
}: CataloguePageConfig<TFilters, TResponse>) => {
  const apiClient = useApiClient()
  const applied = normalise(filters)
  const path = buildPath(applied)
  return useQuery<CataloguePageResult<TFilters, TResponse>>({
    enabled,
    placeholderData: keepPreviousData,
    queryFn: async () => ({ applied, response: await apiClient.get<TResponse>(path) }),
    queryKey: queryKey(applied),
  })
}

export type CatalogueShelfConfig<TFilters, TResponse extends { nextOffset: number | null }> = {
  buildPath: (applied: TFilters, offset: number) => string
  enabled?: boolean
  filters: TFilters
  normalise: (filters: TFilters) => TFilters
  queryKey: (applied: TFilters) => QueryKey
}

/**
 * Infinite-scroll catalogue shelf read backing "Show more" shelves in both
 * Apps and Agent Store catalogues.
 */
export const useCatalogueShelfPages = <TFilters, TResponse extends { nextOffset: number | null }>({
  buildPath,
  enabled = true,
  filters,
  normalise,
  queryKey,
}: CatalogueShelfConfig<TFilters, TResponse>) => {
  const apiClient = useApiClient()
  const applied = normalise(filters)
  return useInfiniteQuery<TResponse>({
    enabled,
    getNextPageParam: (lastPage) => lastPage.nextOffset ?? undefined,
    initialPageParam: 0,
    placeholderData: keepPreviousData,
    queryFn: ({ pageParam }) => apiClient.get<TResponse>(buildPath(applied, Number(pageParam) || 0)),
    queryKey: queryKey(applied),
  })
}
