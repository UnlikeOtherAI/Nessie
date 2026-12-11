import { useInfiniteQuery } from '@tanstack/react-query'
import { DocumentActivityPageSchema } from '@nessie/schemas'
import { historyFeed, type ActivityFeed } from '../../lib/activity-feed'
import { useApiClient } from '../../providers/ApiClientProvider'
import { knowledgeKeys } from './keys'

/**
 * What changed on a document, a page at a time, newest first: its saved
 * versions with who saved them, and its renames, moves, archiving, restoring
 * and publishing. The page says how far back it can answer. A screen that
 * shows the group behind a fold passes `enabled` so opening the document adds
 * no read: the first page is asked for when the fold opens.
 */
export const useDocumentHistory = (pageId: string, options: { enabled?: boolean } = {}) => {
  const client = useApiClient()
  return useInfiniteQuery({
    // Another document's history is not this document's.
    placeholderData: undefined,
    queryKey: knowledgeKeys.history(pageId),
    enabled: options.enabled,
    initialPageParam: null as string | null,
    queryFn: async ({ pageParam }) => DocumentActivityPageSchema.parse(await client.get(
      `/api/knowledge-base/pages/${pageId}/activity${pageParam ? `?before=${encodeURIComponent(pageParam)}` : ''}`)),
    getNextPageParam: (lastPage) => lastPage.next,
  })
}

/** The pages read so far, as the shared Activity group draws them. */
export const documentHistoryFeed = (history: ReturnType<typeof useDocumentHistory>): ActivityFeed => historyFeed({
  ...history,
  // A document's changes name no things: only a ticket's carry sides.
  data: history.data === undefined ? undefined : { pages: history.data.pages.map((page) => ({
    ...page,
    entries: page.entries.map((entry) => ({ ...entry, added: [], from: null, removed: [], to: null })),
  })) },
}, 'document')
