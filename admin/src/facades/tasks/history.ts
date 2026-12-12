import { useInfiniteQuery } from '@tanstack/react-query'
import { TicketActivityPageSchema } from '@nessie/schemas'
import { historyFeed, type ActivityFeed } from '../../lib/activity-feed'
import { useApiClient } from '../../providers/ApiClientProvider'
import { taskKeys } from './keys'

/**
 * What changed on a ticket, a page at a time, newest first. An older page is
 * asked for with the `next` the last one ended with; the page also says how
 * it ended, so the list never reads as complete when it was withheld.
 */
export const useTicketHistory = (taskId: string) => {
  const client = useApiClient()
  return useInfiniteQuery({
    // Another ticket's history is not this ticket's.
    placeholderData: undefined,
    queryKey: taskKeys.history(taskId),
    initialPageParam: null as string | null,
    queryFn: async ({ pageParam }) => TicketActivityPageSchema.parse(await client.get(
      `/api/v1/tasks/${taskId}/activity${pageParam ? `?before=${encodeURIComponent(pageParam)}` : ''}`)),
    getNextPageParam: (lastPage) => lastPage.next,
  })
}

/** The pages read so far, as the shared Activity group draws them. */
export const ticketHistoryFeed = (history: ReturnType<typeof useTicketHistory>): ActivityFeed => historyFeed({
  ...history,
  data: history.data === undefined ? undefined : { pages: history.data.pages.map((page) => ({
    ...page,
    entries: page.entries.map((entry) => ({ ...entry, note: null, versionNumber: null })),
  })) },
}, 'ticket')
