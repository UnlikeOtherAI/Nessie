import { ImapError } from './imap.js'
import { uidWindowEndingAt, type ImapUidWindow } from './imap-uid-window.js'

/** A content-free arrival allocation: uidUntil is exclusive. */
export type MailboxUidRange = { uidFrom: number; uidUntil: number; uidValidity: number }
type Cursor = { offset: number; uidValidity: number | null; windowUpper: number | null }

const stale = (): never => { throw new ImapError('The mailbox folder changed; refresh the list.', 'not_found') }

export const assertMailboxUidRange = (range: MailboxUidRange, uidValidity: number | null): void => {
  if (![range.uidFrom, range.uidUntil, range.uidValidity].every((value) => Number.isSafeInteger(value) && value > 0)
    || range.uidUntil > 4_294_967_296 || range.uidFrom >= range.uidUntil || range.uidValidity !== uidValidity) stale()
}

/** Ordinary list cursors retain their prior format; arrival cursors also bind
 * their folder and immutable UID allocation. Neither can broaden the other. */
export const mailboxMailWindow = (input: {
  cursor?: string; folder: string; uidNext: number | null; uidValidity: number | null; uidRange?: MailboxUidRange
}): { cursor: Cursor; window: ImapUidWindow | null; lowerBound: number } => {
  if (input.uidRange) assertMailboxUidRange(input.uidRange, input.uidValidity)
  if (input.uidNext === null) throw new ImapError('The server did not provide a safe mailbox UID window.', 'protocol')
  let cursor: Cursor = { offset: 0, uidValidity: null, windowUpper: null }
  if (input.cursor) {
    try {
      const raw = JSON.parse(Buffer.from(input.cursor, 'base64url').toString('utf8')) as Record<string, unknown>
      if (!raw || typeof raw !== 'object') return stale()
      const upper = raw['windowUpper'] === undefined ? null : Number(raw['windowUpper'])
      if (!Number.isInteger(raw['offset']) || Number(raw['offset']) < 0
        || (upper !== null && (!Number.isSafeInteger(upper) || upper < 0))) return stale()
      if (raw['folder'] !== undefined && raw['folder'] !== input.folder) return stale()
      const storedRange = raw['uidRange']
      if (input.uidRange) {
        if (!storedRange || typeof storedRange !== 'object'
          || !['uidFrom', 'uidUntil', 'uidValidity'].every((key) =>
            (storedRange as Record<string, unknown>)[key] === input.uidRange?.[key as keyof MailboxUidRange])) {
          return stale()
        }
      } else if (storedRange !== undefined) return stale()
      cursor = { offset: Number(raw['offset']), windowUpper: upper,
        uidValidity: Number.isInteger(raw['uidValidity']) ? Number(raw['uidValidity']) : null }
    } catch { return stale() }
  }
  if (cursor.uidValidity !== null && cursor.uidValidity !== input.uidValidity) return stale()
  const lowerBound = input.uidRange?.uidFrom ?? 1
  const upper = Math.min(cursor.windowUpper ?? (input.uidRange?.uidUntil ?? input.uidNext) - 1,
    (input.uidRange?.uidUntil ?? input.uidNext) - 1, input.uidNext - 1)
  const window = uidWindowEndingAt(upper)
  return { cursor, lowerBound,
    window: window && window.upper >= lowerBound ? { ...window, lower: Math.max(window.lower, lowerBound) } : null }
}

export const mailboxMailCursor = (input: {
  offset: number; uidValidity: number | null; windowUpper: number; folder: string; uidRange?: MailboxUidRange
}): string => Buffer.from(JSON.stringify(input)).toString('base64url')
