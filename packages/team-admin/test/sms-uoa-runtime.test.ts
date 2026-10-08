import assert from 'node:assert/strict'
import test from 'node:test'
import { createUoaSmsRuntime } from '../src/sms-uoa-runtime.js'

const resourceId = '12345678-1234-4234-8234-123456789abc'
const env = { NODE_ENV: 'test', UOA_BASE_URL: 'https://1.1.1.1',
  UOA_SMS_RUNTIME_APP_KEY_NESSIE: `uoa_app_${'r'.repeat(32)}` }

test('only exact product resource absence is accepted; route or proxy 404 remains unavailable', async () => {
  for (const [body, missing] of [
    [{ code: 'BILLING_SMS_RESOURCE_NOT_FOUND', resource_id: resourceId }, true],
    [{ code: 'BILLING_SMS_RESOURCE_NOT_FOUND', resource_id: 'other' }, false],
    [{ message: 'Route not found' }, false],
  ] as const) {
    const machine = createUoaSmsRuntime(env, { fetchImpl: async (_url, init) => {
      const headers = new Headers(init?.headers)
      assert.equal(headers.get('X-UOA-App-Key'), env.UOA_SMS_RUNTIME_APP_KEY_NESSIE)
      assert.equal(headers.has('X-UOA-Actor'), false)
      return Response.json(body, { status: 404 })
    } })!
    if (missing) assert.equal(await machine.numberStatus(resourceId), null)
    else await assert.rejects(machine.numberStatus(resourceId))
  }
})

test('missing monthly cancellation accepts strict ended proof without a fabricated quote', async () => {
  for (const [body, accepted] of [
    [{ resource_id: resourceId, state: 'ended', acquisition_authorized: false }, true],
    [{ resource_id: resourceId, state: 'ended', acquisition_authorized: true }, false],
    [{ resource_id: 'other', state: 'ended', acquisition_authorized: false }, false],
  ] as const) {
    const machine = createUoaSmsRuntime(env, { fetchImpl: async () => Response.json(body) })!
    if (accepted) assert.equal((await machine.cancelNumber(resourceId, 'acquisition_unavailable')).state, 'ended')
    else await assert.rejects(machine.cancelNumber(resourceId, 'acquisition_unavailable'))
  }
})

test('SMS machine client refuses generic billing and Ledger runtime key fallback', () => {
  assert.equal(createUoaSmsRuntime({ UOA_BILLING_APP_KEY_NESSIE: env.UOA_SMS_RUNTIME_APP_KEY_NESSIE }), null)
})
