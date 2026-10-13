import assert from 'node:assert/strict'
import { test } from 'node:test'

import {
  mailboxOrderId, orderMailboxes, parseMailboxOrder,
} from '../src/layouts/admin-shell/clients-menu/mailbox-order'

const mailboxes = [
  { address: 'support@zebra.test', id: 'same', label: 'A label', source: 'gmail' },
  { address: 'SUPPORT@alpha.test', id: 'support', label: 'Z label', source: 'mailbox' },
  { address: 'hello@alpha.test', id: 'hello', label: 'Business email', source: 'mailbox' },
  { address: 'sales@alpha.test', id: 'same', label: 'Sales', source: 'mailbox' },
]
const ids = (rows: typeof mailboxes) => rows.map(mailboxOrderId)

test('mailboxes have a stable domain/local-part order regardless of API order or display labels', () => {
  const expected = ['mailbox:mailbox:hello', 'mailbox:mailbox:same', 'mailbox:mailbox:support', 'mailbox:gmail:same']
  for (let offset = 0; offset < mailboxes.length; offset += 1) {
    const shuffled = [...mailboxes.slice(offset), ...mailboxes.slice(0, offset)]
    assert.deepEqual(ids(orderMailboxes(shuffled)), expected)
    assert.deepEqual(ids(orderMailboxes(shuffled.reverse())), expected)
  }
  assert.equal(mailboxes[0]?.address, 'support@zebra.test', 'sorting never mutates the query result')
})

test('a saved order preserves provider-specific ids and appends newly connected mailboxes alphabetically', () => {
  const saved = ['mailbox:gmail:same', 'mailbox:mailbox:same', 'mailbox:mailbox:removed']
  assert.deepEqual(ids(orderMailboxes(mailboxes, saved)), [
    'mailbox:gmail:same', 'mailbox:mailbox:same', 'mailbox:mailbox:hello', 'mailbox:mailbox:support',
  ])
  assert.deepEqual(ids(orderMailboxes(mailboxes.slice(1), saved)), [
    'mailbox:mailbox:same', 'mailbox:mailbox:hello', 'mailbox:mailbox:support',
  ], 'saved ids cannot reintroduce an unavailable mailbox')
})

test('identical addresses still have a deterministic order', () => {
  const duplicates = mailboxes.map((mailbox) => ({ ...mailbox, address: 'hello@alpha.test' }))
  assert.deepEqual(ids(orderMailboxes(duplicates)), ids(orderMailboxes([...duplicates].reverse())))
})

test('missing, malformed or obsolete local preferences do not break the menu', () => {
  for (const raw of [null, '', '{', '{}', 'false']) assert.deepEqual(parseMailboxOrder(raw), [])
  assert.deepEqual(parseMailboxOrder('["mailbox:gmail:a",4,null,"mailbox:gmail:a","mailbox:mailbox:b"]'),
    ['mailbox:gmail:a', 'mailbox:mailbox:b'])
})
