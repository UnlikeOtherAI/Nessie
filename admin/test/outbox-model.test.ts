import assert from 'node:assert/strict'
import test from 'node:test'

import type { TFunction } from 'i18next'

import {
  messageEdited,
  nextOutboxItem,
  outboxConversationPath,
  outboxCriteria,
  outboxItemPath,
  outboxItemsIn,
  outboxPath,
  outboxSuggestedTime,
  type OutboxItem,
} from '../src/components/features/comms/outbox/outbox-model'
import type { SidebarMenuItem, SidebarMenuRow } from '../src/components/shared/sidebar-menu'
import { outboxMenuGroup } from '../src/layouts/admin-shell/clients-menu/outbox-menu-group'

const REQUEST = '00000000-0000-4000-8000-0000000000e1'
const OTHER = '00000000-0000-4000-8000-0000000000e2'

const item = (id: string, status: OutboxItem['status'], requestId = REQUEST): OutboxItem => ({
  agent: { id: '00000000-0000-4000-8000-0000000000a1', name: 'Rush Sales' },
  agentMessage: { body: 'Hi', subject: 'Hello' }, canChange: true, canSend: true, channel: 'email',
  endpointId: '00000000-0000-4000-8000-0000000000f1', evidence: [], findings: [], from: 'sales@rush.example',
  id, message: { body: 'Hi', subject: 'Hello' }, preparedAt: '2026-11-09T09:00:00.000Z', reason: 'Close by.',
  recipient: { address: `${id}@example.test`, name: id, seed: id }, requestId, requestTitle: 'Pubs',
  revision: 0, rewritten: false, status,
})

test('the address holds the list and the request; To review is the default and unnamed', () => {
  assert.deepEqual(outboxCriteria(''), { view: 'to_review' })
  assert.deepEqual(outboxCriteria(`?view=scheduled&request=${REQUEST}`), { request: REQUEST, view: 'scheduled' })
  assert.deepEqual(outboxCriteria('?view=nonsense'), { view: 'to_review' })
  assert.equal(outboxPath({ view: 'to_review' }), '/comms/outbox')
  assert.equal(outboxItemPath('a b', { view: 'sent' }), '/comms/outbox/a%20b?view=sent')
  assert.equal(outboxConversationPath('c1'), '/comms/conversations/c1')
})

test('a message being sent is listed with the sent ones, and answering opens the next in the same list', () => {
  const items = [item('a', 'to_review'), item('b', 'to_review'), item('c', 'sending'), item('d', 'to_review', OTHER)]
  assert.deepEqual(outboxItemsIn(items, { view: 'sent' }).map((entry) => entry.id), ['c'])
  assert.deepEqual(outboxItemsIn(items, { request: REQUEST, view: 'to_review' }).map((entry) => entry.id), ['a', 'b'])
  assert.equal(nextOutboxItem(items, { view: 'to_review' }, 'a')?.id, 'b')
  assert.equal(nextOutboxItem(items, { view: 'to_review' }, 'd')?.id, 'b', 'the last one opens the one above')
  assert.equal(nextOutboxItem([item('a', 'to_review')], { view: 'to_review' }, 'a'), null)
})

test('an edit is noticed in either field, and a suggested time is offered only while it is ahead', () => {
  assert.equal(messageEdited(item('a', 'to_review')), false)
  assert.equal(messageEdited({ ...item('a', 'to_review'), message: { body: 'Ahoj', subject: 'Hello' } }), true)
  const now = Date.parse('2026-11-09T12:00:00.000Z')
  assert.equal(outboxSuggestedTime({ suggestedSendAt: '2026-11-10T09:00:00.000Z' }, now), '2026-11-10T09:00:00.000Z')
  assert.equal(outboxSuggestedTime({ suggestedSendAt: '2026-11-09T09:00:00.000Z' }, now), null)
  assert.equal(outboxSuggestedTime({}, now), null)
})

test('the menu counts only the lists a person works, and names requests only when there are several', () => {
  const t = ((key: string, options?: { count?: number }) =>
    options?.count === undefined ? key : `${key}:${options.count}`) as unknown as TFunction<'commsOutbox'>
  const counts = { scheduled: 2, sent: 9, skipped: 4, to_review: 5, with_agent: 1 }
  const one = outboxMenuGroup({ counts, requests: [{ id: REQUEST, title: 'Pubs', waiting: 5 }], t },
    '/comms/outbox', '?view=scheduled')
  if (one.items.status !== 'ready') throw new Error('the Outbox section is always ready')
  const rows = one.items.items.filter((row: SidebarMenuItem): row is SidebarMenuRow => row.kind === 'row')
  assert.deepEqual(rows.map((row) => row.id),
    ['outbox:to_review', 'outbox:scheduled', 'outbox:with_agent', 'outbox:sent', 'outbox:skipped'])
  assert.deepEqual(rows.map((row) => row.count?.text), ['5', '2', '1', undefined, undefined])
  assert.equal(rows.find((row) => row.selection === 'current')?.id, 'outbox:scheduled')
  const several = outboxMenuGroup({ counts, requests: [{ id: REQUEST, title: 'Pubs', waiting: 3 },
    { id: OTHER, title: 'Bottle shops', waiting: 2 }], t }, '/comms/inbox', '')
  if (several.items.status !== 'ready') throw new Error('the Outbox section is always ready')
  assert.ok(several.items.items.some((row) => row.id === 'outbox:requests'))
  assert.ok(several.items.items.some((row) => row.id === `outbox:request:${OTHER}`))
})
