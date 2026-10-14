import assert from 'node:assert/strict'
import test from 'node:test'
import { CommsMessageSchema } from '@nessie/schemas'
import { smsBillingFailure } from '../src/components/features/comms/sms-credit-recovery.js'

const message = CommsMessageSchema.parse({
  id: '11111111-1111-4111-8111-111111111111', streamId: '22222222-2222-4222-8222-222222222222',
  kind: 'outbound', body: 'Hello', occurredAt: '2026-10-14T10:00:00.000Z',
  authorLabel: 'Alex', authorUserId: null, deliveryState: 'failed', replyDisposition: null,
  deliveryErrorCode: 'BILLING_SMS_INSUFFICIENT_CREDITS',
})

test('a saved SMS shortage remains distinct from unavailable billing', () => {
  assert.equal(smsBillingFailure(message, 'sms'), 'smsCreditsNotSent')
  assert.equal(smsBillingFailure({ ...message, deliveryErrorCode: 'PREPAID_UNAVAILABLE' }, 'sms'), 'smsBillingNotSent')
})

test('unrelated messages and uncertain provider outcomes never imply exhausted credits', () => {
  for (const provider of ['email', 'facebook', 'instagram'] as const) {
    assert.equal(smsBillingFailure(message, provider), null)
  }
  for (const kind of ['inbound', 'note'] as const) assert.equal(smsBillingFailure({ ...message, kind }, 'sms'), null)
  for (const deliveryState of ['sent', 'pending', 'dispatching', 'delivery_unknown'] as const) {
    assert.equal(smsBillingFailure({ ...message, deliveryState }, 'sms'), null)
  }
  assert.equal(smsBillingFailure({ ...message, deliveryErrorCode: 'PROVIDER_UNAVAILABLE' }, 'sms'), null)
  assert.equal(smsBillingFailure({ ...message, deliveryErrorCode: null }, 'sms'), null)
})
