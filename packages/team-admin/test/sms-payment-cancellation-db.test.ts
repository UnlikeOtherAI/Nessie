import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { withSmsNumber } from './sms-domain-support.js'
import { cancelSmsNumberPayment } from '../src/sms-payment-cancellation.js'
import { purchaseSmsNumber } from '../src/sms-number-acquisition.js'

test('payment cancellation durably fences continuation and needs exact ended proof before freeing the number',
  async () => withSmsNumber(async (f) => {
    const input = { applicationId: f.number.applicationId, number: f.number.number, name: 'Exact mobile',
      description: '', quoteId: 'expired-original-quote', addressId: null, idempotencyKey: randomUUID() }
    await f.prisma.smsNumber.update({ where: { id: f.number.id }, data: { providerSid: null, status: 'reserved' } })
    const acquisition = await f.prisma.smsOperation.findFirstOrThrow({ where: { numberId: f.number.id, kind: 'acquire' } })
    await f.prisma.smsOperation.update({ where: { id: acquisition.id }, data: {
      state: 'awaiting_payment', key: input.idempotencyKey, input } })
    await assert.rejects(cancelSmsNumberPayment(f.deps, f.actor, acquisition.id, async (id) => {
      assert.equal(id, acquisition.id)
      assert.equal((await purchaseSmsNumber(f.deps, f.actor, input)).state, 'payment_cancellation_pending')
      throw new Error('Cancellation response lost')
    }))
    assert.equal((await f.prisma.smsNumber.findUniqueOrThrow({ where: { id: f.number.id } })).status, 'reserved')
    const pending = await cancelSmsNumberPayment(f.deps, f.actor, acquisition.id,
      async () => ({ state: 'refund_required' }))
    assert.equal(pending.state, 'payment_cancellation_pending')
    assert.equal((await purchaseSmsNumber(f.deps, f.actor, input)).state, 'payment_cancellation_pending')
    assert.equal((await cancelSmsNumberPayment(f.deps, f.actor, acquisition.id,
      async () => ({ state: 'ended' }))).state, 'cancelled')
    assert.equal((await f.prisma.smsNumber.findUniqueOrThrow({ where: { id: f.number.id } })).status, 'unacquired')
    assert.equal((await purchaseSmsNumber(f.deps, f.actor, input)).state, 'cancelled')
  }))

test('payment cancellation refuses a provider dispatch or acquired number', async () => withSmsNumber(async (f) => {
  const operation = await f.prisma.smsOperation.findFirstOrThrow({ where: { numberId: f.number.id, kind: 'acquire' } })
  await f.prisma.smsOperation.update({ where: { id: operation.id }, data: {
    state: 'dispatching', input: { number: f.number.number } } })
  await assert.rejects(cancelSmsNumberPayment(f.deps, f.actor, operation.id,
    async () => { throw new Error('Must never cancel provider dispatch') }),
  { code: 'PAYMENT_CANCELLATION_UNAVAILABLE' })
}))
