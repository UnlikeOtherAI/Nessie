import { keepPreviousData, useInfiniteQuery, useQuery } from '@tanstack/react-query'
import type {
  AppCategory,
  AppDetailRecord,
  AppListResponse,
} from '@nessie/schemas'
import type { ApiClient } from '../../lib/api-client'
import { appKeys } from './keys'
import { useApiClient } from '../../providers/ApiClientProvider'

/**
 * Domain facade for the member-facing app catalogue (`GET /api/v1/integrations/apps`), backing
 * `/admin/apps` and `/admin/apps/:slug`.
 *
 * It deliberately does not overlap the `mcp-catalog` facade. That one speaks
 * the owner's governance vocabulary (status, visibility, lock, review queue)
 * and carries transport/auth config; this one speaks the member's ("app",
 * "connected account", "capability") and the server never puts an endpoint,
 * transport, or credential reference in its responses.
 *
 * `GET /api/v1/integrations/apps/categories` has no hook here on purpose: `AppListResponse`
 * already carries the per-category counts the catalogue renders, so a second
 * request would only re-answer a question the first one answered.
 */

export type AppListFilters = {
  category?: AppCategory
  installed?: boolean
  query?: string
  offset?: number
  /** Only Nessie's own apps (Apps › Verified by Nessie), searched and paged on the server. */
  vouched?: boolean
}

/**
 * The catalogue family's invalidation prefix, so the connect and agent-access
 * hooks can refresh every catalogue read from one place after an install,
 * reconnect, or disconnect.
 *
 * It is the shared factory's root rather than its own `['apps']` literal: a
 * second spelling of a prefix stops matching the moment either side moves,
 * which is the drift the per-facade key factories exist to remove.
 */
export const APPS_QUERY_KEY = appKeys.all

const buildSearch = (filters: AppListFilters): string => {
  const params = new URLSearchParams()
  if (filters.query) params.set('query', filters.query)
  if (filters.category) params.set('category', filters.category)
  if (filters.installed) params.set('installed', 'true')
  if (filters.offset) params.set('offset', String(filters.offset))
  if (filters.vouched) params.set('vouched', 'true')
  const query = params.toString()
  return query ? `?${query}` : ''
}

/** Normalised so two spellings of the same request share one cache entry. */
const normalise = (filters: AppListFilters): AppListFilters => ({
  category: filters.category,
  installed: filters.installed === true,
  offset: filters.offset,
  query: filters.query?.trim() ?? '',
  vouched: filters.vouched === true,
})

/**
 * A catalogue response **together with the request it answers**.
 *
 * This pairing is the whole point of the type. `placeholderData` keeps the
 * previous results painted while the next ones load — without it every
 * keystroke blanks the shelf — but that means the rendered rows can belong to
 * an *older* query than the one in component state. Labelling those rows with
 * the new query ("12 results for git") or deciding an empty state from it ("No
 * apps match git") describes a request the server has not answered yet, which
 * is how a page ends up asserting something untrue about data it is showing.
 * Read the narration off `applied`, never off the input the caller last typed.
 */
export type AppCataloguePage = {
  applied: AppListFilters
  response: AppListResponse
}

/**
 * One bounded page of the catalogue.
 *
 * The response is a slice by construction — the featured strip plus a shelf per
 * category, or one category's page, or a search's top results — while the
 * counts it carries (`totalCount`, `installedCount`, `categories[].count`) are
 * server-side aggregates over the unsliced set. So filters go to the *server*:
 * "Installed" is a narrowing of the whole catalogue, and applying it to a
 * loaded slice would both hide apps the caller has connected and disagree with
 * the count printed on the control that applied it. The query goes to the
 * server for the same reason it always did — Postgres owns the weighted ranking
 * and the typo fallback, and the client filters nothing and re-sorts nothing.
 */
export const useApps = (filters: AppListFilters = {}, enabled = true) => {
  const apiClient = useApiClient()
  const applied = normalise(filters)
  const search = buildSearch(applied)

  return useQuery<AppCataloguePage>({
    enabled,
    // Searching re-fetches on every debounced keystroke. Without this the shelf
    // blanks to the pending state between queries, which reads as "no results"
    // for a moment on every letter. `applied` is what keeps the copy honest
    // while that older page is on screen.
    placeholderData: (previous) => previous,
    queryKey: appKeys.list(applied),
    queryFn: async () => ({
      applied,
      response: await apiClient.get<AppListResponse>(`/api/v1/integrations/apps${search}`),
    }),
  })
}

/**
 * The rest of one shelf, a page at a time.
 *
 * A shelf can hold hundreds of apps once the registry has been ingested, so
 * "Show all" fetches rather than expands: the page never holds more cards than
 * a person asked to see. No page size is sent — the server owns that number,
 * and a second opinion here would drift from it.
 *
 * `category: null` is the flat Installed shelf, which spans every category and
 * whose population the server counts as `installedCount`. Progress is measured
 * against whichever of those two SQL totals describes this shelf, so "there is
 * more" is a fact from the database rather than an inference from a
 * full-looking page.
 */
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
        `/api/v1/integrations/apps${buildSearch({
          category: input.category ?? undefined,
          installed: input.installed,
          offset: pageParam,
        })}`,
      ),
    getNextPageParam: (lastPage: AppListResponse, allPages: AppListResponse[]) => {
      const loaded = allPages.reduce((sum, page) => sum + page.apps.length, 0)
      const total = input.category === null
        ? lastPage.installedCount
        : lastPage.categories.find((entry) => entry.category === input.category)?.count ?? 0
      // A page that came back empty ends the walk even if the count disagrees,
      // so a row deleted mid-scroll cannot spin the loader forever.
      return lastPage.apps.length > 0 && loaded < total ? loaded : undefined
    },
  })
}

/**
 * Nessie's own apps, a page at a time, searched on the server: Apps › Verified
 * by Nessie's group of every app in Nessie's manifest. The total is the SQL
 * count of the same set (each app counted once, under its primary category),
 * so "there is more" is the database's answer, as for a shelf.
 */
export const useNessieApps = (query: string) => {
  const apiClient = useApiClient()
  const trimmed = query.trim()

  return useInfiniteQuery({
    initialPageParam: 0,
    // Keeps the previous answer painted while the next search loads, as the catalogue does.
    placeholderData: (previous) => previous,
    queryKey: appKeys.nessie(trimmed),
    queryFn: ({ pageParam }): Promise<AppListResponse> =>
      apiClient.get<AppListResponse>(`/api/v1/integrations/apps${buildSearch({ query: trimmed, offset: pageParam, vouched: true })}`),
    getNextPageParam: (lastPage: AppListResponse, allPages: AppListResponse[]) => {
      const loaded = allPages.reduce((sum, page) => sum + page.apps.length, 0)
      return lastPage.apps.length > 0 && loaded < nessieAppsTotal(lastPage) ? loaded : undefined
    },
  })
}

/** How many of Nessie's apps the server counted for this read. */
export const nessieAppsTotal = (page: AppListResponse): number =>
  page.categories.reduce((sum, entry) => sum + entry.count, 0)

/**
 * One app by its slug. `slug` is the route parameter, so it is optional here
 * and the query simply stays disabled until the router supplies one.
 */
/** Shared with `navigation/prewarm.ts`; see `fetchThreadMessages` for why. */
export const fetchApp = (
  apiClient: ApiClient,
  slug: string,
): Promise<AppDetailRecord> =>
  apiClient.get(`/api/v1/integrations/apps/${encodeURIComponent(slug)}`)

export const useApp = (slug: string | undefined) => {
  const apiClient = useApiClient()

  return useQuery<AppDetailRecord>({
    placeholderData: keepPreviousData,
    queryKey: appKeys.detail(slug),
    queryFn: () => fetchApp(apiClient, slug ?? ''),
    enabled: Boolean(slug),
  })
}
