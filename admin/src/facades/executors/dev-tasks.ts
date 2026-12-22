import { devSnapshot } from '../../lib/dev-snapshots'
import { z } from 'zod'
import { useMemo } from 'react'
import { useInfiniteQuery, type InfiniteData, type QueryClient } from '@tanstack/react-query'
import type { ApiClient } from '@nessie/client-core'
import { ExecutorHostSessionListSchema, MAX_PAGE_LIMIT, type ApiResponse,
  ExecutorSessionCatalogSchema, type ExecutorSessionCatalog, type ExecutorSessionSourceFilter,
  type NativeSessionSource } from '@nessie/schemas'

import { toDevTask, type DevTask } from '../../lib/dev-work'
import { withQueryParams } from '../../lib/url'
import { useApiClient } from '../../providers/ApiClientProvider'
import { executorKeys } from './keys'
import { useExecutorLiveUpdates } from './live-updates'
import { useTeamContentContext } from '../../providers/useTeamContentContext'
import { mergeSessionCatalogPages } from '../../lib/session-catalog'

/**
 * Dev's one read: every piece of coding work on every computer this reader may
 * watch, newest report first. The same route a computer's own Sessions tab
 * reads, asked without a computer — the server decides what comes back, so
 * nothing here narrows it a second time.
 */

/**
 * How often the column follows the computers when nothing tells it sooner.
 * Each machine reports on its sessions with its heartbeat (every 20 s), and
 * the column is a live list a person watches rather than a page they load, so
 * it re-reads a little faster than that and never while the tab is in the
 * background.
 */
export const DEV_TASKS_RECHECK_MS = 10_000

/**
 * The same re-read while the activity socket is connected. Every change a
 * computer reports then arrives as `executor.session.changed` and is applied
 * at once (`./realtime.ts`), so the clock only catches what a missed event
 * would have dropped.
 */
export const DEV_TASKS_FALLBACK_MS = 60_000

export type DevTaskPage = ApiResponse<z.infer<typeof ExecutorHostSessionListSchema>>
export type DevTaskRow = z.infer<typeof ExecutorHostSessionListSchema>[number]

const devTasksPath = (cursor?: string) =>
  withQueryParams('/api/v1/executors/executor-sessions', { limit: MAX_PAGE_LIMIT, cursor })

const CatalogPages = z.object({
  pages: ExecutorSessionCatalogSchema.array(),
  pageParams: z.array(z.object({
    source: z.enum(['codex', 'claude', 'terminal']), cursor: z.string(),
  }).nullish().transform(value => value ?? undefined)),
}).refine(data => data.pages.length > 0 && data.pages.length === data.pageParams.length)

/** The sidebar keeps each loaded page, so saved sessions remain reachable. */
export const useDevTasks = (source: ExecutorSessionSourceFilter = 'all', executorId?: string, enabled = true) => {
  const apiClient = useApiClient()
  const live = useExecutorLiveUpdates()
  const context = useTeamContentContext()
  const query = useInfiniteQuery({
    ...devSnapshot(executorKeys.catalog(context.generation, source, executorId), CatalogPages),
    placeholderData: undefined,
    queryKey: executorKeys.catalog(context.generation, source, executorId),
    enabled,
    initialPageParam: undefined as { source: NativeSessionSource; cursor: string } | undefined,
    getNextPageParam: (_page: ExecutorSessionCatalog, pages: ExecutorSessionCatalog[]) => {
      const next = mergeSessionCatalogPages(pages).find(section => section.availability === 'reported' && section.nextCursor)
      return next?.availability === 'reported' && next.nextCursor ? { source: next.source, cursor: next.nextCursor } : undefined
    },
    queryFn: ({ pageParam }) => apiClient.get(
      withQueryParams('/api/v1/executors/executor-sessions/catalog', {
        source,
        limit: 100,
        executorId,
        pageSource: pageParam?.source,
        cursor: pageParam?.cursor,
      }),
      ExecutorSessionCatalogSchema,
    ),
    refetchInterval: live ? DEV_TASKS_FALLBACK_MS : DEV_TASKS_RECHECK_MS,
  })
  const sections = useMemo(() => mergeSessionCatalogPages(query.data?.pages ?? []), [query.data])
  const tasks = useMemo(() => sections.flatMap(section => section.availability === 'reported'
    ? section.rows.map(row => ({ ...toDevTask(row), source: row.source })) : []), [sections])
  return { hasMore: query.hasNextPage, loadingMore: query.isFetchingNextPage,
    loadMore: () => { void query.fetchNextPage() }, query, sections, tasks }
}

/**
 * One session as Dev lists it, for a reader who may not have the column open:
 * from the column's own pages when they are loaded, otherwise from the newest
 * page of the same read. `null` when this reader may not watch it — the server
 * answers only what they may — or it is older than one page.
 */
export const findDevTask = async (
  queryClient: QueryClient, apiClient: ApiClient, executorId: string, sessionId: string,
): Promise<DevTask | null> => {
  const matches = (row: DevTaskRow) => row.executorId === executorId && row.sessionId === sessionId
  const cached = queryClient.getQueryData<InfiniteData<DevTaskPage>>(executorKeys.devTasks())
    ?.pages.flatMap((page) => page.data).find(matches)
  if (cached) return toDevTask(cached)
  const page = await apiClient.getPage(devTasksPath(), ExecutorHostSessionListSchema)
  const row = page.data.find(matches)
  return row ? toDevTask(row) : null
}
