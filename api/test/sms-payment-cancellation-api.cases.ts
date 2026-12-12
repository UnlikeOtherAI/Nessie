import assert from 'node:assert/strict'
import test from 'node:test'
import { createSmsApiFixture } from './sms-api-fixture.js'
import { UoaBillingError } from '../src/services/uoa-billing-client.js'

test('payment cancellation uses real session CSRF and live organisation management before machine recovery',
  { timeout: 60000 }, async () => {
    const f = await createSmsApiFixture()
    try {
      const op = await f.prisma.smsOperation.findFirstOrThrow({ where: { numberId: f.number.id, kind: 'acquire' } })
      await f.prisma.smsOperation.update({ where: { id: op.id }, data: {
        state: 'awaiting_payment', input: { number: f.number.number } } })
      await f.prisma.smsAllocation.update({ where: { id: f.allocation.id }, data: { endedAt: new Date() } })
      await f.prisma.smsNumber.update({ where: { id: f.number.id }, data: { providerSid: null } })
      let calls = 0
      f.setCancellation(async (resourceId) => {
        calls++; assert.equal(resourceId, op.id); return { state: 'ended' }
      })
      const url = `/api/v1/comms/sms-administration/operations/${op.id}/cancel-payment`
      const owner = { authorization: `Bearer ${f.ownerToken}`, origin: 'http://localhost:5455' }
      assert.equal((await f.app.inject({ method: 'POST', url, payload: {}, headers: {
        authorization: `Bearer ${f.memberToken}`, origin: owner.origin } })).statusCode, 403)
      assert.equal((await f.app.inject({ method: 'POST', url, payload: {}, headers: {
        authorization: owner.authorization, origin: 'https://untrusted.example' } })).statusCode, 403)
      assert.equal(calls, 0)
      const result = await f.app.inject({ method: 'POST', url, headers: owner, payload: {} })
      assert.equal(result.statusCode, 200, result.body)
      assert.equal(result.json().data.state, 'cancelled'); assert.equal(calls, 1)
      f.setBilling({ authority: { quote: async () => [], verify: async () => { throw new Error('Not used') } },
        beginNumber: async () => { throw new Error('Not used') }, numberStatus: async () => {
          throw new UoaBillingError('UOA_BILLING_REAUTH_REQUIRED', 'Renew the signed session.', 401)
        } })
      const renewal = await f.app.inject({ method: 'POST',
        url: `/api/v1/comms/sms-administration/operations/${op.id}/payment-status`, headers: owner, payload: {} })
      assert.equal(renewal.statusCode, 401, renewal.body)
      assert.equal(calls, 1, 'An expired human assertion must never trigger another machine cancellation')
      assert.equal(f.transport.requests.some((row) => row.method === 'POST' && row.path.includes('IncomingPhoneNumbers')), false)
    } finally { await f.close() }
  })
