import assert from 'node:assert/strict'
import { test } from 'node:test'

import { normalizeMetaReceiptWebhook } from '../src/webhook-receipts.js'
import { normalizeMetaWebhook } from '../src/webhook.js'

const PAGE = '101'
const IG = '17841400000000001'
const CUSTOMER = '6152483720011'
const T = 1_790_000_000_000

const delivery = (object: string, accountId: string, messaging: unknown[]) => ({
  object, entry: [{ id: accountId, time: T, messaging }],
})
const fromCustomer = (fields: Record<string, unknown>, timestamp = T + 5_000) => ({
  sender: { id: CUSTOMER }, recipient: { id: PAGE }, timestamp, ...fields,
})

test('a Messenger delivery: its watermark, the messages it names and when the device reported it', () => {
  assert.deepEqual(normalizeMetaReceiptWebhook(delivery('page', PAGE, [
    fromCustomer({ delivery: { mids: ['m_1', 'm_2'], watermark: T, seq: 37 } }),
  ])), [{
    provider: 'facebook', accountId: PAGE, customerId: CUSTOMER, kind: 'delivered',
    watermark: new Date(T).toISOString(), messageIds: ['m_1', 'm_2'],
    occurredAt: new Date(T + 5_000).toISOString(),
  }])
})

test('a Messenger read carries a watermark and no ids', () => {
  const [receipt] = normalizeMetaReceiptWebhook(delivery('page', PAGE, [
    fromCustomer({ read: { watermark: T + 1_000 } }),
  ]))
  assert.equal(receipt?.kind, 'read')
  assert.equal(receipt?.watermark, new Date(T + 1_000).toISOString())
  assert.deepEqual(receipt?.messageIds, [])
})

test('an Instagram seen names the message it means and no watermark', () => {
  const [receipt] = normalizeMetaReceiptWebhook(delivery('instagram', IG, [{
    sender: { id: '9001' }, recipient: { id: IG }, timestamp: T, read: { mid: 'aWdfZAG1faXRlbTox' },
  }]))
  assert.equal(receipt?.provider, 'instagram')
  assert.equal(receipt?.accountId, IG)
  assert.equal(receipt?.customerId, '9001')
  assert.equal(receipt?.kind, 'read')
  assert.equal(receipt?.watermark, null)
  assert.deepEqual(receipt?.messageIds, ['aWdfZAG1faXRlbTox'])
})

test('a receipt that names neither a watermark nor a message, or comes from the account itself, is dropped', () => {
  assert.deepEqual(normalizeMetaReceiptWebhook(delivery('page', PAGE, [
    fromCustomer({ delivery: { mids: [], watermark: 0 } }),
    fromCustomer({ read: {} }),
    fromCustomer({ read: { watermark: 'yesterday' } }),
    { sender: { id: PAGE }, recipient: { id: CUSTOMER }, timestamp: T, read: { watermark: T } },
    { sender: { id: CUSTOMER }, timestamp: T, read: { watermark: T } },
    { sender: { id: CUSTOMER }, recipient: { id: PAGE }, read: { watermark: T } },
  ])), [])
})

test('messages, echoes, reactions, comments and unknown objects are not receipts', () => {
  assert.deepEqual(normalizeMetaReceiptWebhook(delivery('page', PAGE, [
    fromCustomer({ message: { mid: 'm_9', text: 'díky moc!! uz to mam' } }),
    fromCustomer({ reaction: { mid: 'm_1', action: 'react', reaction: 'love' } }),
    { sender: { id: PAGE }, recipient: { id: CUSTOMER }, timestamp: T, message: { mid: 'm_e', is_echo: true } },
  ])), [])
  assert.deepEqual(normalizeMetaReceiptWebhook({ object: 'page', entry: [{ id: PAGE, changes: [{ field: 'feed' }] }] }), [])
  assert.deepEqual(normalizeMetaReceiptWebhook(delivery('whatsapp_business_account', PAGE, [
    fromCustomer({ read: { watermark: T } }),
  ])), [])
  assert.deepEqual(normalizeMetaReceiptWebhook(null), [])
  assert.deepEqual(normalizeMetaReceiptWebhook('{"object":"page"}'), [])
})

test('a receipt and a message in one delivery are each read by their own normaliser', () => {
  const body = delivery('page', PAGE, [
    fromCustomer({ read: { watermark: T } }),
    fromCustomer({ message: { mid: 'm_10', text: 'ok' } }, T + 6_000),
  ])
  assert.equal(normalizeMetaReceiptWebhook(body).length, 1)
  assert.deepEqual(normalizeMetaWebhook(body).map((event) => event.messageId), ['m_10'])
})
