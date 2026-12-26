import assert from 'node:assert/strict'
import test from 'node:test'

import { ClientsOutboxReadInputSchema, redactDetectedSecrets } from '@nessie/schemas'

import { decodeOutboxCursor, encodeOutboxCursor, type CursorFilters } from './clients-outbox-cursor.js'

/*
 * `clients_outbox_read` pages by a keyset bound to the read it was given for
 * (docs/standards/clients-outbox.md → "Agent tools"): another list or other
 * filters refuse the cursor rather than silently reusing it.
 */

const ITEM = '00000000-0000-4000-8000-000000000001'
const FILTERS: CursorFilters = { view: 'sent', binding: 'org.team.agent', lifecycle: null, requestId: null, conversationId: null,
  since: '2026-11-01T00:00:00.000Z', until: null }

test('the agent can copy the cursor from screened output into its next screened tool call', () => {
  const filters = { ...FILTERS, binding: Array(3).fill(ITEM).join('.'), requestId: ITEM }
  const position = { at: new Date('2026-12-23T17:45:00.123Z'), id: 'cbdb604d-a0e0-4562-bd76-69dd71926f21' }
  const legacy = Buffer.from(JSON.stringify({ f: filters, ...position })).toString('base64url')
  assert.notEqual(redactDetectedSecrets(legacy), legacy, 'the old format was masked in tool output')
  assert.deepEqual(decodeOutboxCursor(legacy, filters), position, 'saved positions survive a worker update')
  assert.equal(decodeOutboxCursor(legacy, FILTERS), null)
  assert.equal(decodeOutboxCursor(redactDetectedSecrets(legacy), filters), null)

  for (const at of [position.at, null]) {
    const cursor = encodeOutboxCursor(filters, { ...position, at })
    const output = JSON.parse(redactDetectedSecrets(JSON.stringify({ nextCursor: cursor })))
    const args = ClientsOutboxReadInputSchema.parse(JSON.parse(redactDetectedSecrets(JSON.stringify({
      view: filters.view, requestId: filters.requestId, since: filters.since, cursor: output.nextCursor,
    }))))
    assert.equal(args.cursor, cursor)
    assert.deepEqual(decodeOutboxCursor(args.cursor, filters), { ...position, at })
    assert.equal(decodeOutboxCursor(cursor.replace(position.id, ITEM), filters), null)
    assert.equal(decodeOutboxCursor(cursor.slice(0, -1), filters), null)
    assert.equal(decodeOutboxCursor(cursor + '|extra', filters), null)
  }
})

test('missing time is refused on lists ordered by a required timestamp', () => {
  const position = { at: null, id: ITEM }
  for (const filters of [{ ...FILTERS, view: 'to_review' as const },
    { ...FILTERS, view: null, lifecycle: 'prospect' }]) {
    const legacy = Buffer.from(JSON.stringify({ f: filters, ...position })).toString('base64url')
    assert.equal(decodeOutboxCursor(legacy, filters), null)
    assert.equal(decodeOutboxCursor(encodeOutboxCursor(filters, position), filters), null)
  }
})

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
