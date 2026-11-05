import assert from 'node:assert/strict'
import test from 'node:test'

import { isProviderRefusal, outreachSettlementForAnswer, type OutreachKeyMessage } from './answer.js'

const message = (deliveryState: string | null, deliveryErrorCode: string | null = null): OutreachKeyMessage =>
  ({ conversationId: 'c', deliveryErrorCode, deliveryState, id: 'm' })

test('a send the provider took is sent; one whose answer never came is unknown and never sent again', () => {
  assert.deepEqual(outreachSettlementForAnswer({ kind: 'sent' }, message('sent')), { to: 'sent' })
  assert.deepEqual(outreachSettlementForAnswer({ kind: 'sent' }, message('dispatching')), { to: 'sent' })
  assert.equal(outreachSettlementForAnswer({ kind: 'sent' }, message('delivery_unknown')).to, 'unknown')
  assert.equal(outreachSettlementForAnswer({ kind: 'sent' }, null).to, 'unknown', 'a send that left no message')
})

test('a refusal with a message that may have left is unknown, whatever its code says', () => {
  for (const state of ['pending', 'dispatching', 'delivery_unknown', 'sent']) {
    for (const code of ['REPLY_UNAVAILABLE', 'BILLING_SMS_INSUFFICIENT_CREDITS', 'DELIVERY_UNKNOWN', 'SENDER_FAULT']) {
      assert.equal(outreachSettlementForAnswer({ code, kind: 'refused' }, message(state)).to, 'unknown',
        `${code} over a ${state} message`)
    }
  }
})

test('a refusal before anything was claimed follows the settle table', () => {
  assert.deepEqual(outreachSettlementForAnswer({ code: 'BILLING_SMS_INSUFFICIENT_CREDITS', kind: 'refused' }, null),
    { pause: { reason: 'credits', retryMs: null }, to: 'pending' })
  assert.equal(outreachSettlementForAnswer({ code: 'FORBIDDEN', kind: 'refused' }, null).to, 'pending')
  assert.deepEqual(outreachSettlementForAnswer({ code: 'ADDRESS_INVALID', kind: 'refused' }, null),
    { reason: 'no_address', to: 'skipped' })
  assert.equal(outreachSettlementForAnswer({ code: 'SOMETHING_NEW', kind: 'refused' }, null).to, 'unknown',
    'a code nobody taught the table is never guessed to be safe')
})

test('a refusal whose message failed is the provider saying no, unless it means "not now"', () => {
  assert.deepEqual(outreachSettlementForAnswer({ code: 'PROVIDER_REJECTED', kind: 'refused' },
    message('failed', 'TWILIO_30007')), { failure: 'TWILIO_30007', to: 'failed' })
  assert.deepEqual(outreachSettlementForAnswer({ code: 'PROVIDER_REJECTED', kind: 'refused' },
    message('failed', 'TWILIO_21610')), { reason: 'opted_out', to: 'skipped' }, 'a STOP the provider holds')
  assert.deepEqual(outreachSettlementForAnswer({ code: 'PROVIDER_FAILED', kind: 'refused' }, message('failed')),
    { failure: 'PROVIDER_FAILED', to: 'failed' }, "a mailbox's certain failure")
  assert.equal(outreachSettlementForAnswer({ code: 'REPLY_UNAVAILABLE', kind: 'refused' }, message('failed')).to,
    'pending', 'a claim the sender gave back before the provider: a new key next time')
  assert.deepEqual(outreachSettlementForAnswer({ code: 'NEEDS_REAUTHORIZATION', kind: 'refused' },
    message('failed')), { pause: { reason: 'senderUnavailable', retryMs: 600_000 }, to: 'pending' })
})

test("a number another person's conversation holds is failed, and counts as nobody's refusal", () => {
  const settlement = outreachSettlementForAnswer({ kind: 'held' }, null)
  assert.deepEqual(settlement, { failure: 'CONVERSATION_HELD', to: 'failed' })
  assert.equal(isProviderRefusal(null, settlement), false)
  assert.equal(isProviderRefusal(message('failed'), { failure: 'TWILIO_30007', to: 'failed' }), true)
  assert.equal(isProviderRefusal(message('failed'), { pause: null, to: 'pending' }), false)
})
