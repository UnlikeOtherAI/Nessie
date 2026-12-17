/** What a list source tells the list's state: one query, as React Query reports it. */
export type ListSource = {
  isPending: boolean
  isError: boolean
  hasNextPage: boolean
  rowCount: number
}

/**
 * Whether an agent's conversation list is loading, failed, empty or ready,
 * judged over every source it draws together — its conversations, its
 * exchanges and, across every room, each workspace fold's own query (tickets,
 * documents, events). One source still loading keeps the page loading, one
 * failing fails it, and the page is empty (or matches nothing) only when every
 * source is empty with nothing more to page.
 */
export const conversationListState = (sources: readonly ListSource[]): 'pending' | 'error' | 'empty' | 'ready' => {
  if (sources.some((source) => source.isPending)) return 'pending'
  if (sources.some((source) => source.isError)) return 'error'
  return sources.every((source) => source.rowCount === 0 && !source.hasNextPage) ? 'empty' : 'ready'
}
