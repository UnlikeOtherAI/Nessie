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

/**
 * The state of a list drawn in two halves that each stand on their own — an
 * agent DM's Ongoing and its chats. The whole list loads only while no half
 * has answered; once one has, it is drawn (`ready`) and a half still loading
 * shows a loading row where its rows will be. A half that failed with
 * nothing to show (`isError` is a first-load error here) is left out, so the
 * other half is still drawn and the failed one keeps its own retry note; the
 * list fails only when every half did. Once every half has answered,
 * `conversationListState` over the halves that did not fail.
 */
export const splitListState = (halves: readonly ListSource[]): 'pending' | 'error' | 'empty' | 'ready' => {
  if (halves.every((half) => half.isPending)) return 'pending'
  // Nothing is said to be empty while a half may yet bring rows.
  if (halves.some((half) => half.isPending)) return 'ready'
  const answered = halves.filter((half) => !half.isError)
  return answered.length === 0 ? 'error' : conversationListState(answered)
}

/**
 * Several queries read as one source: an agent DM's chats and its exchanges
 * with other agents are one half of its list. The source loads while any of
 * them loads, fails when any fails, and is empty only when all are.
 */
export const joinedSource = (sources: readonly ListSource[]): ListSource => ({
  hasNextPage: sources.some((source) => source.hasNextPage),
  isError: sources.some((source) => source.isError),
  isPending: sources.some((source) => source.isPending),
  rowCount: sources.reduce((total, source) => total + source.rowCount, 0),
})

/**
 * What one half of a split list draws where its rows go once the list is
 * drawn (`splitListState`): a loading row while it has not answered, its own
 * retry note when it failed with nothing to show, otherwise its rows.
 */
export const splitHalfSlot = (half: ListSource): 'rows' | 'loading' | 'failed' =>
  half.isPending ? 'loading' : half.isError ? 'failed' : 'rows'

/**
 * Whether a room or browse list may show the previous list's rows while its
 * own first page loads: only the same list under another page size or search.
 * A room key names its room at [4] and its half of a DM (`bound`) at [7]; a
 * browse key names its page size at [4], the workspace kind it folds (`work`)
 * at [6], `bound` at [7] and the project at [8] (`agentKeys`). Ongoing and the
 * chats under it are two lists: neither may stand in for the other.
 */
export const sameConversationList = (previous: readonly unknown[] | undefined, next: readonly unknown[]): boolean => {
  if (!previous || previous[1] !== next[1] || previous[3] !== next[3]) return false
  if (next[3] === 'room') return previous[4] === next[4] && previous[7] === next[7]
  if (next[3] === 'browse') return previous[6] === next[6] && previous[7] === next[7] && previous[8] === next[8]
  return false
}
