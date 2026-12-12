import assert from 'node:assert/strict'
import test from 'node:test'

import { decodeOutboxCursor, encodeOutboxCursor, type CursorFilters } from './clients-outbox-cursor.js'

/*
 * `clients_outbox_read` pages by a keyset bound to the read it was given for
 * (docs/standards/clients-outbox.md → "Agent tools"): another list or other
 * filters refuse the cursor rather than silently reusing it.
 */

const ITEM = '00000000-0000-4000-8000-000000000001'
const FILTERS: CursorFilters = { view: 'sent', binding: 'org.team.agent', lifecycle: null, requestId: null, conversationId: null,
  since: '2026-11-01T00:00:00.000Z', until: null }

test('a cursor resumes only the read it was given for', () => {
  const at = new Date('2026-11-09T10:00:00.000Z')
  const cursor = encodeOutboxCursor(FILTERS, { at, id: ITEM })
  assert.deepEqual(decodeOutboxCursor(cursor, FILTERS), { at, id: ITEM })
  assert.equal(decodeOutboxCursor(cursor, { ...FILTERS, binding: 'org.another-team.agent' }), null)
  assert.equal(decodeOutboxCursor(cursor, { ...FILTERS, lifecycle: 'prospect' }), null)
  assert.equal(decodeOutboxCursor(cursor, { ...FILTERS, view: 'skipped' }), null)
  assert.equal(decodeOutboxCursor(cursor, { ...FILTERS, requestId: ITEM }), null)
  assert.equal(decodeOutboxCursor(cursor, { ...FILTERS, conversationId: ITEM }), null)
  assert.equal(decodeOutboxCursor(cursor, { ...FILTERS, since: null }), null)
  assert.equal(decodeOutboxCursor(cursor, { ...FILTERS, until: '2026-11-30T00:00:00.000Z' }), null)
  assert.equal(decodeOutboxCursor(Buffer.from(JSON.stringify({ v: 'sent', o: 25 })).toString('base64url'), FILTERS),
    null, 'an offset cursor is not accepted')
  assert.deepEqual(decodeOutboxCursor(encodeOutboxCursor(FILTERS, { at: null, id: ITEM }), FILTERS),
    { at: null, id: ITEM })
})
