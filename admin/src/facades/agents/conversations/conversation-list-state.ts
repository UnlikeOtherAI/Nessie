import { ApiClientError } from '@nessie/client-core'

/** What a list source tells the list's state: one query, as React Query reports it. */
export type ListSource = {
  isPending: boolean
  isError: boolean
  hasNextPage: boolean
  rowCount: number
  nextFailed?: boolean
}

export type ConversationPageFailure = { scope: string; cursor: string | null }

/** A second press should join a pending append. A poll, however, only reads
 * known pages. Let the explicit request for an older page supersede it. */
export const fetchOlderConversations = (query: {
  isFetchingNextPage: boolean
  fetchNextPage: () => unknown
}) => {
  if (!query.isFetchingNextPage) void query.fetchNextPage()
}

const accessRefused = (error: unknown) =>
  error instanceof ApiClientError && [401, 403, 404].includes(error.status)

/** A poll re-reads the successful pages only. It can restore access, but it
 * cannot resolve a failed append if the same cursor is still waiting. */
export const conversationPageFailure = (
  held: ConversationPageFailure | null, scope: string, cursor: string | null,
  query: { error: unknown; isFetchNextPageError: boolean; isSuccess: boolean },
): ConversationPageFailure | null => {
  const prior = held?.scope === scope ? held : null
  if (accessRefused(query.error)) return prior?.cursor === null ? prior : { scope, cursor: null }
  if (prior?.cursor === null && !query.isSuccess) return prior
  if (!cursor) return null
  if (prior?.cursor === cursor) return prior
  return query.isFetchNextPageError ? { scope, cursor } : null
}

/** An older page can fail after the reader has already opened a list. Keep
 * those rows on a temporary failure, but never on a refusal of access. */
export const conversationPageSource = (query: {
  error: unknown
  hasNextPage: boolean
  isError: boolean
  isFetchNextPageError: boolean
  isLoadingError: boolean
  isPending: boolean
  pageFailure?: ConversationPageFailure | null
}, rowCount: number, split: boolean): ListSource => {
  const refused = query.pageFailure?.cursor === null || accessRefused(query.error)
  const nextFailed = (query.isFetchNextPageError || Boolean(query.pageFailure)) && !refused
  return {
    rowCount, hasNextPage: query.hasNextPage, isPending: query.isPending, nextFailed,
    isError: refused || (split ? query.isLoadingError : query.isError && !nextFailed),
  }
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
 * The state of a list drawn in parts that each stand on their own — an agent
 * DM's Ongoing, its chats and its exchanges with other agents. The whole list
 * loads only while no part has answered; once one has, it is drawn (`ready`)
 * and a part still loading shows a loading row where its rows will be. A part
 * that failed with nothing to show (`isError` is a first-load error here)
 * keeps its own retry note while the others are drawn; the list fails only
 * when every part did. It is empty only when every part that answered is
 * empty and none is loading or failed.
 */
export const splitListState = (halves: readonly ListSource[]): 'pending' | 'error' | 'empty' | 'ready' => {
  if (halves.every((half) => half.isPending)) return 'pending'
  // Nothing is said to be empty while a part may yet bring rows.
  if (halves.some((half) => half.isPending)) return 'ready'
  const answered = halves.filter((half) => !half.isError)
  if (answered.length === 0) return 'error'
  // A failed part's note stands, so the list is not empty beside it.
  return answered.length < halves.length ? 'ready' : conversationListState(answered)
}

/** What one part of a split list draws where its rows go once the list is drawn. */
export type ListSlot = 'rows' | 'loading' | 'failed'

/**
 * What one part of a split list draws where its rows go once the list is
 * drawn (`splitListState`): a loading row while it has not answered, its own
 * retry note when it failed with nothing to show, otherwise its rows.
 */
export const splitHalfSlot = (half: ListSource): ListSlot =>
  half.isPending ? 'loading' : half.isError ? 'failed' : 'rows'

export type ConversationListLayout = {
  state: 'pending' | 'error' | 'empty' | 'ready'
  ongoing: ListSlot
  chats: ListSlot
  exchanges: ListSlot
  /** The one loading row or retry note under the chat rows, if any. */
  note: Exclude<ListSlot, 'rows'> | null
}

/**
 * How an agent's conversation list is drawn from its reads.
 *
 * An agent DM's own list (`ongoing` present) is split: Ongoing, the chats and
 * the exchanges with other agents are each a source of its own
 * (`splitListState`). The chat rows are drawn as soon as the conversations
 * read answers, and the exchanges' rows join them when that read answers.
 * Under the chat rows stands one note: the chats' own loading row or retry
 * note while they have no rows to show, else the exchanges' while that read
 * is pending or failed with nothing to show.
 *
 * Any other list (every conversation, with the Activity page's folds) is
 * judged as one (`conversationListState`), and draws every part's rows.
 */
export const conversationListLayout = (input: {
  ongoing: ListSource | null
  chats: ListSource
  exchanges: ListSource | null
  folds: readonly ListSource[]
}): ConversationListLayout => {
  const exchanges = input.exchanges ? [input.exchanges] : []
  const pageNote = input.chats.nextFailed || input.exchanges?.nextFailed ? 'failed' : null
  if (!input.ongoing) {
    return { state: conversationListState([input.chats, ...exchanges, ...input.folds]),
      ongoing: 'rows', chats: 'rows', exchanges: 'rows', note: pageNote }
  }
  const chats = splitHalfSlot(input.chats)
  const exchangeSlot = input.exchanges ? splitHalfSlot(input.exchanges) : 'rows'
  return {
    state: splitListState([input.ongoing, input.chats, ...exchanges]),
    ongoing: splitHalfSlot(input.ongoing),
    chats,
    exchanges: exchangeSlot,
    note: chats !== 'rows' ? chats : exchangeSlot !== 'rows' ? exchangeSlot : pageNote,
  }
}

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
