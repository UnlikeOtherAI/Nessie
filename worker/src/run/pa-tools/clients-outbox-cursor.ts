import { createHash } from 'node:crypto'

import { OutboxViewSchema, type OutboxView } from '@nessie/schemas'
import type { OutboxPagePosition } from '@nessie/team-admin'
import { z } from 'zod'

/** What a cursor was issued for: the list and every filter of the read that gave it. */
export type CursorFilters = { view: OutboxView | null; binding: string; lifecycle: string | null;
  requestId: string | null; conversationId: string | null
  since: string | null; until: string | null }

// A run started before the worker update can still have a saved page position.
const LegacyCursor = z.object({
  f: z.object({ view: OutboxViewSchema.nullable(), binding: z.string(), lifecycle: z.string().nullable(),
    requestId: z.string().nullable(), conversationId: z.string().nullable(),
    since: z.string().nullable(), until: z.string().nullable() }).strict(),
  at: z.string().datetime().nullable(), id: z.string().uuid(),
}).strict()

const Page = z.tuple([z.literal('ob1'), z.union([z.string().datetime(), z.literal('-')]),
  z.string().uuid(), z.string()])

/**
 * Keep the keyset readable through tool secret filtering. A single base64 blob
 * looks like a credential. The labelled checksum binds the position to the
 * exact query even if an agent transcribes it incorrectly. Reads still check
 * the agent's current channel access on every page.
 */
export const encodeOutboxCursor = (filters: CursorFilters, position: OutboxPagePosition): string => {
  const { binding, view, lifecycle, requestId, conversationId, since, until } = filters
  const at = position.at?.toISOString() ?? '-'
  const digest = createHash('sha256').update(JSON.stringify([
    binding, view, lifecycle, requestId, conversationId, since, until, at, position.id,
  ])).digest('hex')
  return `ob1|${at}|${position.id}|sha256:${digest}`
}

/** Where a cursor of exactly this read resumes, or null for a malformed cursor or another read's. */
export const decodeOutboxCursor = (value: string, filters: CursorFilters): OutboxPagePosition | null => {
  try {
    // Created and lifecycle queue times are required. Other lists can include
    // rows that have no time yet (e.g. a send in progress).
    const needsTime = filters.view === 'to_review' || (!filters.view && filters.lifecycle !== null)
    if (value.startsWith('ob1|')) {
      const [, at, id] = Page.parse(value.split('|'))
      if (needsTime && at === '-') return null
      const position = { at: at === '-' ? null : new Date(at), id }
      return encodeOutboxCursor(filters, position) === value ? position : null
    }
    const cursor = LegacyCursor.parse(JSON.parse(Buffer.from(value, 'base64url').toString('utf8')))
    if (needsTime && cursor.at === null) return null
    const position = { at: cursor.at ? new Date(cursor.at) : null, id: cursor.id }
    return encodeOutboxCursor(cursor.f, position) === encodeOutboxCursor(filters, position) ? position : null
  } catch {
    return null
  }
}
