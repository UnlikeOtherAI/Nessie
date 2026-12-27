import assert from 'node:assert/strict'
import test from 'node:test'

import type { TFunction } from 'i18next'

import {
  messageEdited,
  nextOutboxItem,
  outboxActiveFilterCount,
  outboxConversationPath,
  outboxCriteria,
  outboxItemCanQuickSend,
  outboxItemCanQuickSkip,
  outboxItemHasTracking,
  outboxItemIsRewriting,
  outboxItemPath,
  outboxItemsIn,
  outboxOthersWaiting,
  outboxPath,
  outboxRecipientPerson,
  outboxSendAllInput,
  outboxSuggestedTime,
  type OutboxItem,
} from '../src/facades/comms/outbox-model'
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

test('Send all snapshots just the eligible revisions in the loaded queue', () => {
  const ready = item('a', 'to_review')
  const rows = [ready, item('b', 'scheduled'), item('c', 'to_review', OTHER),
    { ...item('d', 'to_review'), canSend: false }, { ...item('e', 'to_review'), revision: 8 }]
  const criteria = outboxCriteria(`?unsent=true&view=to_review&mine=true&request=${REQUEST}`)
  const batch = outboxSendAllInput(rows, criteria)
  ready.revision++
  rows.push(item('f', 'to_review'))
  assert.deepEqual(batch, { view: 'to_review', request: REQUEST, mine: true, unsent: true,
    confirmed: [{ id: 'a', expectedRevision: 0 }, { id: 'e', expectedRevision: 8 }] })
  assert.equal(outboxSendAllInput(rows, outboxCriteria('?unsent=true')), null)
  assert.equal(outboxSendAllInput([], criteria), null)
  const many = Array.from({ length: 501 }, (_, index) => item(String(index), 'scheduled'))
  assert.equal(outboxSendAllInput(many, { view: 'scheduled' })?.confirmed.length, 500)
})

test('the address holds the list and the request; To review is the default and unnamed', () => {
  assert.deepEqual(outboxCriteria(''), { view: 'to_review' })
  assert.deepEqual(outboxCriteria(`?view=scheduled&request=${REQUEST}`), { request: REQUEST, view: 'scheduled' })
  assert.deepEqual(outboxCriteria('?view=nonsense'), { view: 'to_review' })
  assert.equal(outboxPath({ view: 'to_review' }), '/comms/outbox')
  assert.equal(outboxItemPath('a b', { view: 'sent' }), '/comms/outbox/a%20b?view=sent')
  assert.equal(outboxConversationPath('c1'), '/comms/conversations/c1')
  const mine = { mine: true, request: REQUEST, view: 'scheduled' } as const
  assert.deepEqual(outboxCriteria(new URL(outboxPath(mine), 'https://example.test').search), mine)
  assert.deepEqual(outboxCriteria('?mine=false'), { view: 'to_review' })
  assert.match(outboxItemPath('a', mine), /[?&]mine=true/)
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

test('the Outbox lists current work by stage and preserves its five status queues', () => {
  const t = ((key: string, options?: { count?: number }) =>
    options?.count === undefined ? key : `${key}:${options.count}`) as unknown as TFunction<'commsOutbox'>
  const counts = { scheduled: 2, sent: 9, skipped: 4, to_review: 5, with_agent: 1 }
  const one = outboxMenuGroup({ counts, stages: [], lifecycleLabel: 'Lifecycle', t },
    '/comms/outbox', '?view=scheduled')
  if (one.items.status !== 'ready') throw new Error('the Outbox section is always ready')
  const rows = one.items.items.filter((row: SidebarMenuItem): row is SidebarMenuRow => row.kind === 'row')
  assert.deepEqual(rows.map((row) => row.id),
    ['outbox:to_review', 'outbox:scheduled', 'outbox:with_agent', 'outbox:sent', 'outbox:skipped'])
  assert.deepEqual(rows.map((row) => row.count?.text), ['5', '2', '1', undefined, undefined])
  assert.equal(rows.find((row) => row.selection === 'current')?.id, 'outbox:scheduled')
  const firstFold = one.items.items.at(-1)
  assert.ok(firstFold?.kind === 'fold' && firstFold.children.status === 'ready')
  assert.deepEqual(firstFold.children.items.map(row => row.id), ['outbox:unsent'])
  const empty = outboxMenuGroup({ counts: { ...counts, scheduled: 0, sent: 0, to_review: 0, with_agent: 0 },
    lifecycleLabel: 'Lifecycle', t }, '/comms/outbox', '')
  assert.ok(empty.items.status === 'ready')
  assert.equal(empty.items.items.length, 5, 'skipped items alone leave Lifecycle hidden')
  const several = outboxMenuGroup({ counts, stages: [{ key: 'cold', label: 'Cold', count: 5 },
    { key: 'client', label: 'Client', count: 0 }], lifecycleLabel: 'Lifecycle', t },
    '/comms/outbox', '?view=scheduled&lifecycle=cold')
  if (several.items.status !== 'ready') throw new Error('the Outbox section is always ready')
  const fold = several.items.items.at(-1)
  assert.ok(fold?.kind === 'fold' && fold.children.status === 'ready')
  assert.equal(fold.label, 'LIFECYCLE')
  const stages = fold.children.items.filter((row): row is SidebarMenuRow => row.kind === 'row')
  assert.deepEqual(stages.map(row => [row.label, row.count?.text, row.selection, row.to]),
    [['sales.unsent', '8', undefined, '/comms/outbox?unsent=true'],
      ['Cold', '5', 'current', '/comms/outbox?lifecycle=cold']])
})

test('Not sent yet combines only the three unsent queues and keeps the status and Mine filters in the address', () => {
  const rows = [item('a', 'to_review'), item('b', 'scheduled'), item('c', 'with_agent'),
    item('d', 'sending'), item('e', 'sent'), item('f', 'skipped')]
  const all = outboxCriteria('?unsent=true')
  assert.deepEqual(outboxCriteria('?unsent=true&view=sent'), all)
  assert.deepEqual(outboxItemsIn(rows, all).map(row => row.id), ['a', 'b', 'c'])
  const filtered = outboxCriteria('?view=scheduled&unsent=true&mine=true')
  assert.equal(outboxItemPath('b', filtered), '/comms/outbox/b?view=scheduled&unsent=true&mine=true')
  assert.deepEqual(outboxItemsIn(rows, filtered).map(row => row.id), ['b'])
})

test('a stage opens all live statuses and keeps an explicit status across item navigation', () => {
  const all = outboxCriteria('?lifecycle=prospect')
  const filtered = outboxCriteria('?view=to_review&lifecycle=prospect')
  assert.equal(outboxPath(all), '/comms/outbox?lifecycle=prospect')
  assert.deepEqual(outboxCriteria('?view=skipped&lifecycle=prospect'), all)
  assert.equal(outboxItemPath('a', filtered), '/comms/outbox/a?view=to_review&lifecycle=prospect')
  const rows = [item('a', 'sent'), item('b', 'scheduled'), item('c', 'skipped'), item('d', 'to_review')]
    .map(row => ({ ...row, lifecycle: 'prospect' }))
  assert.deepEqual(outboxItemsIn(rows, all).map(row => row.id), ['a', 'b', 'd'])
  assert.deepEqual(outboxItemsIn(rows, filtered).map(row => row.id), ['d'])
})

test('outboxOthersWaiting uses both loaded items and summary counts across multi-page or filtered batches', () => {
  const first = item('a', 'to_review')
  const second = item('b', 'to_review')
  assert.equal(outboxOthersWaiting(undefined, [first, second], []), 0)
  assert.equal(outboxOthersWaiting(first, [first], []), 0)
  assert.equal(outboxOthersWaiting(first, [first, second], []), 1)
  assert.equal(outboxOthersWaiting(first, [first, second], [{ id: REQUEST, title: 'Pubs', agentName: 'Rush', waiting: 80 }]), 79)
  assert.equal(outboxOthersWaiting(item('s1', 'scheduled'), [first, second],
    [{ id: REQUEST, title: 'Pubs', agentName: 'Rush', waiting: 10 }]), 10)
})

test('a name that only repeats the business is not shown twice', () => {
  const to = (name: string, business?: string) => ({ address: 'a@example.test', business, name, seed: 'a' })
  assert.equal(outboxRecipientPerson(to('Restaurace Plavecká', 'Restaurace Plavecká')), null)
  assert.equal(outboxRecipientPerson(to('  restaurace  plavecká ', 'Restaurace Plavecká')), null)
  assert.equal(outboxRecipientPerson(to('Radniční sklípek Litoměřice', 'Radniční sklípek')), null)
  assert.equal(outboxRecipientPerson(to('Jana Nováková', 'Restaurace Plavecká')), 'Jana Nováková')
  assert.equal(outboxRecipientPerson(to('Dvořák', 'Café Dvořák a syn')), 'Dvořák')
  assert.equal(outboxRecipientPerson(to('Jana Nováková')), 'Jana Nováková')
})

test('row status helpers block sending during agent rewrite and detect tracking and active filters', () => {
  const ready = item('a', 'to_review')
  const rewriting = item('b', 'with_agent')
  const scheduled = item('c', 'scheduled')
  assert.equal(outboxItemIsRewriting(rewriting), true)
  assert.equal(outboxItemIsRewriting(ready), false)
  assert.equal(outboxItemCanQuickSend(ready), true)
  assert.equal(outboxItemCanQuickSend(scheduled), true)
  assert.equal(outboxItemCanQuickSend(rewriting), false)
  assert.equal(outboxItemCanQuickSend({ ...ready, canSend: false }), false)
  assert.equal(outboxItemCanQuickSend({ ...ready, message: { body: 'Hi', subject: '  ' } }), false)
  assert.equal(outboxItemCanQuickSkip(ready), true)
  assert.equal(outboxItemCanQuickSkip(rewriting), false)
  assert.equal(outboxItemCanQuickSkip(scheduled), false)

  assert.equal(outboxItemHasTracking(ready), true)
  assert.equal(outboxItemHasTracking({ ...ready, message: { ...ready.message, trackOpens: false } }), false)
  assert.equal(outboxItemHasTracking({ ...ready, trackingAllowed: false }), false)
  assert.equal(outboxItemHasTracking({ ...item('s', 'sent'), pixelIssued: true }), true)
  assert.equal(outboxItemHasTracking({ ...item('s', 'sent'), pixelIssued: false }), false)
  assert.equal(outboxItemHasTracking({ ...ready, channel: 'sms' }), false)

  assert.equal(outboxActiveFilterCount({ view: 'to_review' }), 0)
  assert.equal(outboxActiveFilterCount({ view: 'sent', mine: true, delivery: 'bounced', request: REQUEST }), 3)
  assert.equal(outboxActiveFilterCount({ lifecycle: 'cold' }), 1)
})
