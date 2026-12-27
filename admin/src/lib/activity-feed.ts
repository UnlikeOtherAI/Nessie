import type {
  ActivityActor,
  ActivityPageEnd,
  ActivityRef,
  ActivityRetention,
  DocumentActivityKind,
  TicketActivityKind, TicketWorkHistoryEntry,
} from '@nessie/schemas'

/**
 * What the Activity group draws (docs/standards/history-reads.md): one change,
 * whichever journal it came from. A ticket's changes are read from its
 * `TaskEvent` rows and a document's from its versions and the Documents change
 * journal, but the group answers one question on both — what changed, and who
 * changed it — so it takes one shape.
 */
export type ActivityItem = {
  added: ActivityRef[]
  at: string
  actor: ActivityActor
  from: ActivityRef | null
  id: string
  kind: DocumentActivityKind | TicketActivityKind | 'work'
  work?: TicketWorkHistoryEntry | undefined
  /** A version note or the currently visible body of a ticket comment. */
  note: string | null
  removed: ActivityRef[]
  to: ActivityRef | null
  /** The version a `version_saved` change made; null for every other change. */
  versionNumber: number | null
}

export type ActivityThing = 'document' | 'ticket'

/**
 * The group's whole input. `end` and `retention` come from the last page read:
 * the first says whether to offer more, and the second how far back the
 * journal answers at all, so the group never presents a withheld or windowed
 * list as complete.
 */
export type ActivityFeed = {
  thing: ActivityThing
  entries: ActivityItem[]
  end: ActivityPageEnd
  retention: ActivityRetention
  /** What the shared loading, error and retry line asks of any query. */
  query: { isError: boolean; isLoading: boolean; refetch: () => unknown }
  isFetchingMore: boolean
  fetchMore: () => void
}

type HistoryQuery = {
  data?: {
    pages: ReadonlyArray<{ end: ActivityPageEnd; entries: readonly ActivityItem[]; retention: ActivityRetention }>
  }
  isError: boolean
  isFetchingNextPage: boolean
  isLoading: boolean
  fetchNextPage: () => unknown
  refetch: () => unknown
}

/** The pages a history query has read so far, as the Activity group takes them. */
export const historyFeed = (history: HistoryQuery, thing: ActivityThing): ActivityFeed => {
  const pages = history.data?.pages ?? []
  const last = pages.at(-1)
  return {
    thing,
    entries: pages.flatMap((page) => [...page.entries]),
    end: last?.end ?? 'history',
    retention: last?.retention ?? { kind: 'with_thing' },
    query: { isError: history.isError, isLoading: history.isLoading, refetch: history.refetch },
    isFetchingMore: history.isFetchingNextPage,
    fetchMore: () => void history.fetchNextPage(),
  }
}
