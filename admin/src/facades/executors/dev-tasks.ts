import { useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import { ExecutorHostSessionListSchema, MAX_PAGE_LIMIT } from '@nessie/schemas'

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

/**
 * The newest page is the whole column. A person watching coding work is
 * looking at what is live now, which is a handful of rows; the rest is
 * history, and a computer's own Sessions tab pages through it properly.
 * `hasMore` is carried so the column can say it is showing the newest rather
 * than pretend it is showing all.
 */
export const useDevTasks = () => {
  const apiClient = useApiClient()
  const query = useQuery({
    gcTime: 0,
    placeholderData: undefined,
    queryKey: executorKeys.devTasks(),
    queryFn: () => apiClient.getPage(
      `/api/executor-sessions?limit=${MAX_PAGE_LIMIT}`, ExecutorHostSessionListSchema,
    ),
    refetchInterval: DEV_TASKS_RECHECK_MS,
  })
  const tasks = useMemo<DevTask[]>(() => (query.data?.data ?? []).map(toDevTask), [query.data])
  return { hasMore: query.data?.meta?.hasMore ?? false, query, tasks }
}
