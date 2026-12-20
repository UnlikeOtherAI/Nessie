/**
 * An agent DM's **Ongoing** section: the conversations something reports into
 * on its own, above the chats (docs/plans/2026-12-17-agent-conversation-organisation.md
 * → Doors). Classic's column and Tree's menu draw it from these rules, so the
 * two cannot disagree about how many rows it opens with or what "Show more" does.
 */

/** Rows the section opens with. */
export const ONGOING_FIRST_ROWS = 5

/** Rows asked for at a time: the first page holds the opening five and the first press's rows. */
export const ONGOING_PAGE_SIZE = 15

/**
 * The rows the section shows. Folded, the first five, unless the conversation
 * on screen is further down: then through it, so the row the reader stands
 * in is never hidden behind "Show more". Expanded, every row loaded.
 */
export const ongoingWindow = <T extends { id: string }>(input: {
  activeThreadId: string | null
  expanded: boolean
  hasNextPage: boolean
  rows: readonly T[]
}): { hasMore: boolean; rows: readonly T[] } => {
  if (input.expanded) return { hasMore: input.hasNextPage, rows: input.rows }
  const active = input.rows.findIndex((row) => row.id === input.activeThreadId)
  const shown = Math.max(ONGOING_FIRST_ROWS, active + 1)
  return {
    hasMore: input.rows.length > shown || input.hasNextPage,
    rows: input.rows.slice(0, shown),
  }
}

/**
 * What a press of "Show more" does: open the section, showing every row
 * loaded; and ask for the next page when those are all already shown.
 */
export const ongoingShowMore = (input: {
  expanded: boolean
  hasNextPage: boolean
  loaded: number
  shown: number
}): { expanded: true; fetchNextPage: boolean } => ({
  expanded: true,
  fetchNextPage: input.hasNextPage && (input.expanded || input.loaded <= input.shown),
})
