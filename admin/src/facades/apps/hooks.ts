import { useInfiniteQuery } from '@tanstack/react-query'
import type { AppCategory, AppDetailRecord, AppListResponse } from '@nessie/schemas'
import { withQueryParams } from '../../lib/url'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useApiQuery } from '../shared/api-hooks'
import { useCataloguePage, type CataloguePageResult } from '../shared/catalogue-hooks'
import { fetchApp } from './fetchers'
import { appKeys } from './keys'

export { fetchApp }

export type AppListFilters = {
  category?: AppCategory
  installed?: boolean
  query?: string
  offset?: number
  /** Only Nessie's own apps (Apps › Verified by Nessie), searched and paged on the server. */
  vouched?: boolean
}

export const APPS_QUERY_KEY = appKeys.all

const appsPath = (filters: AppListFilters): string =>
  withQueryParams('/api/v1/integrations/apps', {
    query: filters.query,
    category: filters.category,
    installed: filters.installed,
    offset: filters.offset || undefined,
    vouched: filters.vouched,
  })

/** Normalised so two spellings of the same request share one cache entry. */
const normalise = (filters: AppListFilters): AppListFilters => ({
  category: filters.category,
  installed: filters.installed === true,
  offset: filters.offset,
  query: filters.query?.trim() ?? '',
  vouched: filters.vouched === true,
})

export type AppCataloguePage = CataloguePageResult<AppListFilters, AppListResponse>

export const useApps = (filters: AppListFilters = {}, enabled = true) =>
  useCataloguePage<AppListFilters, AppListResponse>({
    buildPath: appsPath,
    enabled,
    filters,
    normalise,
    queryKey: appKeys.list,
  })

export const useAppShelfPages = (input: {
  category: AppCategory | null
  enabled: boolean
  installed: boolean
}) => {
  const apiClient = useApiClient()

  return useInfiniteQuery({
    enabled: input.enabled,
    initialPageParam: 0,
    queryKey: appKeys.shelf(input.category, input.installed),
    queryFn: ({ pageParam }): Promise<AppListResponse> =>
      apiClient.get<AppListResponse>(
        appsPath({ category: input.category ?? undefined, installed: input.installed, offset: pageParam }),
      ),
    getNextPageParam: (lastPage: AppListResponse, allPages: AppListResponse[]) => {
      const loaded = allPages.reduce((sum, page) => sum + page.apps.length, 0)
      const total = input.category === null
        ? lastPage.installedCount
        : lastPage.categories.find((entry) => entry.category === input.category)?.count ?? 0
      return lastPage.apps.length > 0 && loaded < total ? loaded : undefined
    },
  })
}

export const useNessieApps = (query: string) => {
  const apiClient = useApiClient()
  const trimmed = query.trim()

  return useInfiniteQuery({
    initialPageParam: 0,
    placeholderData: (previous) => previous,
    queryKey: appKeys.nessie(trimmed),
    queryFn: ({ pageParam }): Promise<AppListResponse> =>
      apiClient.get<AppListResponse>(appsPath({ query: trimmed, offset: pageParam, vouched: true })),
    getNextPageParam: (lastPage: AppListResponse, allPages: AppListResponse[]) => {
      const loaded = allPages.reduce((sum, page) => sum + page.apps.length, 0)
      return lastPage.apps.length > 0 && loaded < nessieAppsTotal(lastPage) ? loaded : undefined
    },
  })
}

/** How many of Nessie's apps the server counted for this read. */
export const nessieAppsTotal = (page: AppListResponse): number =>
  page.categories.reduce((sum, entry) => sum + entry.count, 0)

export const useApp = (slug: string | undefined) =>
  useApiQuery<AppDetailRecord>({
    enabled: Boolean(slug),
    keepPrevious: true,
    queryFn: (apiClient) => fetchApp(apiClient, slug ?? ''),
    queryKey: appKeys.detail(slug),
  })
