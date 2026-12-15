import assert from 'node:assert/strict'
import { test } from 'node:test'

import type { CommsLatestDelivery } from '@nessie/schemas'
import { receiptTimeLabel, replyTicks, replyTicksAt } from '../src/components/features/comms/delivery-ticks.js'

const delivery = (fields: Partial<CommsLatestDelivery>): CommsLatestDelivery => ({
  deliveryState: 'sent', deliveredAt: null, readAt: null, ...fields,
})

test('a reply shows a clock, one tick, two ticks, then seen — and says so in words when a person must act', () => {
  assert.equal(replyTicks(delivery({ deliveryState: 'pending' })), 'clock')
  assert.equal(replyTicks(delivery({ deliveryState: 'dispatching' })), 'clock')
  assert.equal(replyTicks(delivery({})), 'sent')
  assert.equal(replyTicks(delivery({ deliveredAt: '2026-10-11T12:04:00.000Z' })), 'delivered')
  assert.equal(replyTicks(delivery({
    deliveredAt: '2026-10-11T12:04:00.000Z', readAt: '2026-10-11T12:10:00.000Z',
  })), 'read')
  assert.equal(replyTicks(delivery({ deliveryState: 'delivery_unknown' })), 'unknown')
  assert.equal(replyTicks(delivery({ deliveryState: 'failed' })), 'failed')
  assert.equal(replyTicks(delivery({ deliveryState: null })), null, 'a customer message has no ticks')
})

test('receipts only count once the provider accepted the reply', () => {
  // A receipt is only ever written on a sent reply; were one present on another
  // state, the send's own outcome still decides what a person sees.
  assert.equal(replyTicks(delivery({ deliveryState: 'failed', readAt: '2026-10-11T12:10:00.000Z' })), 'failed')
  assert.equal(replyTicks(delivery({ deliveryState: 'dispatching', deliveredAt: '2026-10-11T12:04:00.000Z' })), 'clock')
})

test('the ticks name the instant of their own state', () => {
  const sentAt = '2026-10-11T12:00:00.000Z'
  const receipts = delivery({ deliveredAt: '2026-10-11T12:04:00.000Z', readAt: '2026-10-11T12:10:00.000Z' })
  assert.equal(replyTicksAt('read', receipts, sentAt), '2026-10-11T12:10:00.000Z')
  assert.equal(replyTicksAt('delivered', receipts, sentAt), '2026-10-11T12:04:00.000Z')
  assert.equal(replyTicksAt('sent', receipts, sentAt), sentAt)
  assert.equal(replyTicksAt('clock', receipts, sentAt), null)
})

test('a receipt from today reads as the clock alone; an older one carries its date', () => {
  const now = new Date(2026, 9, 11, 18, 0)
  const today = new Date(2026, 9, 11, 12, 4).toISOString()
  assert.equal(receiptTimeLabel(today, 'en-GB', now), '12:04')
  assert.equal(receiptTimeLabel(today, 'cs', now), '12:04')
  const earlier = receiptTimeLabel(new Date(2026, 9, 9, 12, 4).toISOString(), 'en-GB', now)
  assert.match(earlier, /9 Oct 2026/)
  assert.match(earlier, /12:04/)
})
