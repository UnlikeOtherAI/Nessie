import { OutboxViewSchema, type OutboxView } from '@nessie/schemas'
import type { OutboxPagePosition } from '@nessie/team-admin'
import { z } from 'zod'

/** What a cursor was issued for: the list and every filter of the read that gave it. */
export type CursorFilters = { view: OutboxView | null; binding: string; lifecycle: string | null;
  requestId: string | null; conversationId: string | null
  since: string | null; until: string | null }

/**
 * A page resumes after the last item's own list time and id (a keyset), so an
 * item moving to another list never shifts the next page. The cursor names
 * the filters it was given for; another read's filters refuse it.
 */
const CursorSchema = z.object({
  f: z.object({ view: OutboxViewSchema.nullable(), binding: z.string(), lifecycle: z.string().nullable(),
    requestId: z.string().nullable(), conversationId: z.string().nullable(),
    since: z.string().nullable(), until: z.string().nullable() }).strict(),
  at: z.string().datetime().nullable(), id: z.string().uuid(),
}).strict()

const sameFilters = (left: CursorFilters, right: CursorFilters): boolean =>
  left.binding === right.binding && left.lifecycle === right.lifecycle && left.view === right.view
  && left.requestId === right.requestId && left.conversationId === right.conversationId
  && left.since === right.since && left.until === right.until

export const encodeOutboxCursor = (filters: CursorFilters, position: OutboxPagePosition): string =>
  Buffer.from(JSON.stringify({ f: filters, at: position.at?.toISOString() ?? null, id: position.id }))
    .toString('base64url')

/** Where a cursor of exactly this read resumes, or null for a malformed cursor or another read's. */
export const decodeOutboxCursor = (value: string, filters: CursorFilters): OutboxPagePosition | null => {
  try {
    const cursor = CursorSchema.parse(JSON.parse(Buffer.from(value, 'base64url').toString('utf8')))
    return sameFilters(cursor.f, filters) ? { at: cursor.at ? new Date(cursor.at) : null, id: cursor.id } : null
  } catch {
    return null
  }
}
