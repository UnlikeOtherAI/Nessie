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
export const useTicketHistory = (taskId: string, timeline = false) => {
  const client = useApiClient()
  return useInfiniteQuery({
    // Another ticket's history is not this ticket's.
    placeholderData: undefined,
    queryKey: timeline ? [...taskKeys.history(taskId), 'timeline'] : taskKeys.history(taskId),
    refetchOnMount: timeline ? 'always' : true,
    refetchInterval: timeline ? 10_000 : false,
    initialPageParam: null as string | null,
    queryFn: async ({ pageParam }) => {
      const params = new URLSearchParams()
      if (timeline) params.set('timeline', '1')
      if (pageParam) params.set('before', pageParam)
      const suffix = params.size ? '?' + params.toString() : ''
      return TicketActivityPageSchema.parse(await client.get('/api/v1/tasks/' + taskId + '/activity' + suffix))
    },
    getNextPageParam: (lastPage) => lastPage.next,
  })
}

/** The pages read so far, as the shared Activity group draws them. */
export const ticketHistoryFeed = (history: ReturnType<typeof useTicketHistory>): ActivityFeed => historyFeed({
  ...history,
  data: history.data === undefined ? undefined : { pages: history.data.pages.map((page) => ({
    ...page,
    entries: page.entries.map((entry) => ({ ...entry, note: entry.comment ?? null, versionNumber: null })),
  })) },
}, 'ticket')
