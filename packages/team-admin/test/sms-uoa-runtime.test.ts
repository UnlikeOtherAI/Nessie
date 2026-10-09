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

test('strict missing dispatch, grant and standing hold proofs fence delayed financial admission', async () => {
  const binding = { dispatchId: resourceId, fingerprint: 'a'.repeat(64), resourceId, allocationId: resourceId,
    accountSid: `AC${'a'.repeat(32)}`, from: '+447700900123', to: '+447700900456',
    teamId: resourceId, maxSegments: 1, grantId: null, delegateId: null }
  const cases: { value: object; action: (machine: NonNullable<ReturnType<typeof createUoaSmsRuntime>>) => Promise<void> }[] = [
    { value: { dispatch_id: resourceId, state: 'released', can_dispatch: false },
      action: (machine) => machine.release(binding, null) },
    { value: { grant_id: resourceId, state: 'revoked' }, action: (machine) => machine.revokeGrant(resourceId) },
    { value: { number_id: resourceId, allocation_id: resourceId, state: 'retired', can_fund: false },
      action: (machine) => machine.retireStanding(resourceId, resourceId) },
  ]
  for (const entry of cases) {
    const machine = createUoaSmsRuntime(env, { fetchImpl: async () => Response.json(entry.value) })!
    await assert.doesNotReject(entry.action(machine))
    const malformed = createUoaSmsRuntime(env, { fetchImpl: async () => Response.json({ ...entry.value, extra: true }) })!
    await assert.rejects(entry.action(malformed))
  }
})

test('incoming recovery carries exact original org/team scope without a reconstructed human assertion', async () => {
  const sid = `SM${'b'.repeat(32)}`
  const machine = createUoaSmsRuntime(env, { fetchImpl: async (_url, init) => {
    assert.deepEqual(JSON.parse(String(init?.body)), { product: 'nessie', number_id: resourceId,
      allocation_id: resourceId, message_sid: sid, organisation_id: 'original-org', team_id: 'original-team' })
    assert.equal(new Headers(init?.headers).has('X-UOA-Actor'), false)
    return Response.json({ message_sid: sid, state: 'uncollected', consumed_credits: null, uncollected_credits: '3' })
  } })!
  assert.equal((await machine.inboundReceipt(resourceId, resourceId, sid,
    { organizationId: 'original-org', teamId: 'original-team' })).state, 'uncollected')
})
