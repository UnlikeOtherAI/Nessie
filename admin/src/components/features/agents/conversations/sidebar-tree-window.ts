import type { AgentConversationRecord } from '@nessie/schemas'

/**
 * How many of an agent DM's conversations the Channels menu lists under the
 * agent's row when the reader prefers Tree (`navigationStyle: 'tree'`).
 *
 * A list opens with what was said in the last two days, never fewer than three
 * rows and never more than fifteen. Load more adds ten to whatever is shown,
 * as often as the reader presses it
 * (docs/plans/2026-09-29-navigation-style-preference.md).
 */

/** The most rows an opened list starts with, however busy the last two days were. */
export const SIDEBAR_TREE_MAX_ROWS = 15

/** The fewest an opened list starts with, when that many exist. */
export const SIDEBAR_TREE_MIN_ROWS = 3

/**
 * Rows the server is asked for at a time. It is the opening maximum, so the
 * first page always holds the whole opening list and opening a row is one read.
 */
export const SIDEBAR_TREE_PAGE_SIZE = SIDEBAR_TREE_MAX_ROWS

/** How recent a conversation has to be to count towards the opening list. */
export const SIDEBAR_TREE_RECENT_MS = 2 * 24 * 60 * 60 * 1000

/** How many more rows each press of Load more shows. */
export const SIDEBAR_TREE_LOAD_MORE_STEP = 10

type Dated = Pick<AgentConversationRecord, 'createdAt' | 'lastActivityAt'>

/**
 * The instant a conversation is ordered by: its last message, or its own
 * creation for the one nothing has been said in yet (a silent General row, or
 * the empty conversation its reader is standing in).
 */
const activityAt = (row: Dated): number => Date.parse(row.lastActivityAt ?? row.createdAt)

/**
 * How many of `rows` a list opens with: those active within two days of `now`,
 * held between three and fifteen. `rows` are newest first, so the recent ones
 * are its first rows, and the count stops at the first that is not. A date
 * that cannot be read is not recent.
 *
 * This is a limit and not a length: with two conversations in all, the list
 * shows two.
 */
export const initialTreeReveal = (rows: readonly Dated[], now: number): number => {
  const cutoff = now - SIDEBAR_TREE_RECENT_MS
  let recent = 0
  for (const row of rows) {
    if (!(activityAt(row) >= cutoff)) break
    recent += 1
  }
  return Math.min(SIDEBAR_TREE_MAX_ROWS, Math.max(SIDEBAR_TREE_MIN_ROWS, recent))
}

/**
 * What a press of Load more does: show ten more than are shown now, and ask
 * the server for the next page when those ten reach past the rows loaded so
 * far. Rows already loaded appear at once, with no request.
 *
 * "Shown" is the limit or the rows loaded, whichever is fewer: the limit runs
 * ahead of the screen while a page is on its way, and stays ahead when that
 * page never arrives, so counting from it would show fifteen more on the retry.
 */
export const loadMoreStep = (input: {
  hasNextPage: boolean
  /** How many rows the list is asked to show now. */
  limit: number
  /** Every row loaded so far, shown or not. */
  loaded: number
}): { fetchNextPage: boolean; target: number } => {
  const target = Math.min(input.limit, input.loaded) + SIDEBAR_TREE_LOAD_MORE_STEP
  return { fetchNextPage: target > input.loaded && input.hasNextPage, target }
}
