import type { z } from 'zod'
import { useMemo } from 'react'
import { useInfiniteQuery } from '@tanstack/react-query'
import { ExecutorHostSessionListSchema, MAX_PAGE_LIMIT, type ApiResponse } from '@nessie/schemas'

import { toDevTask, type DevTask } from '../../lib/dev-work'
import { useApiClient } from '../../providers/ApiClientProvider'
import { executorKeys } from './keys'

/**
 * Dev's one read: every piece of coding work on every computer this reader may
 * watch, newest report first. The same route a computer's own Sessions tab
 * reads, asked without a computer — the server decides what comes back, so
 * nothing here narrows it a second time.
 */

/**
 * How often the column follows the computers. Each machine reports on its
 * sessions with its heartbeat (every 20 s), and the column is a live list a
 * person watches rather than a page they load, so it re-reads a little faster
 * than that and never while the tab is in the background.
 */
export const DEV_TASKS_RECHECK_MS = 10_000

/** The sidebar keeps each loaded page, so saved sessions remain reachable. */
export const useDevTasks = () => {
  const apiClient = useApiClient()
  const query = useInfiniteQuery({
    gcTime: 0,
    placeholderData: undefined,
    queryKey: executorKeys.devTasks(),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (page: ApiResponse<z.infer<typeof ExecutorHostSessionListSchema>>) =>
      page.meta?.nextCursor ?? undefined,
    queryFn: ({ pageParam }) => apiClient.getPage(
      `/api/executor-sessions?limit=${MAX_PAGE_LIMIT}${pageParam ? `&cursor=${encodeURIComponent(pageParam)}` : ''}`,
      ExecutorHostSessionListSchema,
    ),
    refetchInterval: DEV_TASKS_RECHECK_MS,
  })
  const tasks = useMemo<DevTask[]>(() => [...new Map((query.data?.pages ?? [])
    .flatMap((page) => page.data).map((row) => [`${row.executorId}:${row.sessionId}`, toDevTask(row)])).values()],
  [query.data])
  return { hasMore: query.hasNextPage, loadingMore: query.isFetchingNextPage,
    loadMore: () => { void query.fetchNextPage() }, query, tasks }
}
