import assert from 'node:assert/strict'
import test from 'node:test'

import { listOutboxItems, outboxPagePosition } from '../src/outbox/reads.js'
import { outboxItemView } from '../src/outbox/view.js'

/*
 * An Outbox list pages by its own time and the id (docs/standards/clients-outbox.md
 * → "Agent tools"), never by an offset, so an item moving to another list
 * between two reads never shifts the next page.
 */

const SCOPE = { organizationId: 'org-1', teamId: 'team-1' }
const ITEM = '00000000-0000-4000-8000-000000000001'

const capture = () => {
  const calls: Array<Record<string, unknown>> = []
  return { calls, db: { outboxItem: { findMany: async (args: Record<string, unknown>) => {
    calls.push(args)
    return []
  } } } as never }
}

test('a page resumes after the last item’s own time and id, not after a count', async () => {
  const { calls, db } = capture()
  const at = new Date('2026-11-10T09:00:00.000Z')
  await listOutboxItems(db, SCOPE, { view: 'to_review' }, { after: { at, id: ITEM }, limit: 10 })
  const args = calls[0]!
  assert.equal(args['skip'], undefined, 'no offset')
  assert.deepEqual(args['orderBy'], [{ createdAt: 'asc' }, { id: 'asc' }])
  assert.deepEqual((args['where'] as { AND: unknown[] }).AND.at(-1), { OR: [
    { createdAt: { gt: at } }, { AND: [{ createdAt: at }, { id: { gt: ITEM } }] }, { createdAt: null },
  ] })

  await listOutboxItems(db, SCOPE, { view: 'sent' }, { after: { at: null, id: ITEM } })
  assert.deepEqual(calls[1]!['orderBy'], [{ sentAt: { sort: 'desc', nulls: 'first' } }, { id: 'asc' }])
  assert.deepEqual((calls[1]!['where'] as { AND: unknown[] }).AND.at(-1), { OR: [
    { AND: [{ sentAt: null }, { id: { gt: ITEM } }] }, { sentAt: { not: null } },
  ] }, 'a message still sending comes first, then every sent one')
})

test('the position is the list’s own time', () => {
  const row = { id: ITEM, createdAt: new Date('2026-11-01T00:00:00Z'), sentBackAt: new Date('2026-11-05T00:00:00Z'),
    scheduledFor: null, sentAt: null, skippedAt: null } as never
  assert.deepEqual(outboxPagePosition('with_agent', row), { at: new Date('2026-11-05T00:00:00Z'), id: ITEM })
  assert.deepEqual(outboxPagePosition('scheduled', row), { at: null, id: ITEM })
})

const viewRow = () => ({ id: ITEM, requestId: ITEM, request: { title: 'Pubs', agent: { id: ITEM, name: 'Rush' } },
    endpointId: ITEM, endpoint: { address: 'a@b.example', label: '', provider: 'email', status: 'active' },
    channel: 'email', status: 'to_review', revision: 0, recipientAddress: 'x@y.example', recipientName: 'X',
    recipientBusiness: null, recipientRole: null, createdAt: new Date(), reason: 'r', findings: [], evidence: [],
    subject: 's', body: 'b', agentSubject: 's', agentBody: 'b', suggestedSendAt: null, rewrittenAt: null,
    sentBackAt: null, sentBackByUserId: null, sentBackNote: null, scheduledFor: null, scheduledByUserId: null,
    sentAt: null, sentByUserId: null, conversationId: null, skippedAt: null, skippedByUserId: null,
    failureCode: null, failedAt: null }) as never

test('the view says what the reader may change, item by item, once the writers release sends it', () => {
  const row = viewRow()
  const readOnly = outboxItemView(row, {
    answerable: new Set(), names: new Map(), sendable: new Set(), emitCanChange: true })
  assert.equal(readOnly.canChange, false)
  assert.equal(readOnly.canSend, false)
  const answerer = outboxItemView(row, {
    answerable: new Set([ITEM]), names: new Map(), sendable: new Set([ITEM]), emitCanChange: true })
  assert.equal(answerer.canChange, true)
  assert.equal(answerer.canSend, true)
})

test('with the Clients writers held back, an item carries no canChange for the previous strict reader', () => {
  const item = outboxItemView(viewRow(), { answerable: new Set([ITEM]), names: new Map(), sendable: new Set([ITEM]) })
  assert.equal('canChange' in item, false)
  assert.equal(item.canSend, true)
})
