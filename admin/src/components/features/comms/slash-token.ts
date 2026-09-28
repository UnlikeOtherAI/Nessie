/**
 * The composer's `/` shortcut (docs/plans/2026-09-28-comms/inbox.md §5): a
 * slash typed at the start of the text or after whitespace opens the saved
 * replies, filtered by what follows it. A slash inside a word ("and/or", a
 * URL) never does, and a space ends the token, so a sentence typed after a
 * stray slash can never pick a reply by Enter.
 */

export type SlashToken = {
  /** The slash's index. */
  start: number
  /** Where the token's word ends, at or after the caret. */
  end: number
  /** What has been typed after the slash, up to the caret. */
  query: string
}

export const slashTokenAt = (text: string, caret: number): SlashToken | null => {
  const before = text.slice(0, caret)
  const start = before.lastIndexOf('/')
  if (start < 0) return null
  if (start > 0 && !/\s/u.test(before[start - 1] ?? '')) return null
  const query = before.slice(start + 1)
  if (/\s/u.test(query)) return null
  const rest = /^\S*/u.exec(text.slice(caret))?.[0] ?? ''
  return { start, end: caret + rest.length, query }
}

/**
 * The token the picker answers, unless Escape dismissed the one at this
 * slash; a new slash anywhere opens it again.
 */
export const activeSlashToken = (
  text: string,
  caret: number,
  dismissedStart: number | null,
): SlashToken | null => {
  const token = slashTokenAt(text, caret)
  return token && token.start !== dismissedStart ? token : null
}

/** The text with the token replaced by the reply, and where the caret lands after it. */
export const replaceSlashToken = (text: string, token: SlashToken, reply: string): { text: string; caret: number } => ({
  text: `${text.slice(0, token.start)}${reply}${text.slice(token.end)}`,
  caret: token.start + reply.length,
})
