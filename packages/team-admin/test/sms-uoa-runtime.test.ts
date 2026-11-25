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
  const binding = { numberType: 'mobile' as const, dispatchId: resourceId, fingerprint: 'a'.repeat(64), resourceId, allocationId: resourceId,
    accountSid: `AC${'a'.repeat(32)}`, from: '+447700900123', to: '+447700900456',
    teamId: resourceId, maxSegments: 1, grantId: null, delegateId: null }
  const cases: { value: object
    action: (machine: NonNullable<ReturnType<typeof createUoaSmsRuntime>>) => Promise<void> }[] = [
    { value: { dispatch_id: resourceId, state: 'released', can_dispatch: false },
      action: (machine) => machine.release(binding, null) },
    { value: { grant_id: resourceId, state: 'revoked' }, action: (machine) => machine.revokeGrant(resourceId) },
    { value: { number_id: resourceId, allocation_id: resourceId, state: 'retired', can_fund: false },
      action: (machine) => machine.retireStanding(resourceId, resourceId) },
  ]
  for (const entry of cases) {
    const machine = createUoaSmsRuntime(env, { fetchImpl: async () => Response.json(entry.value) })!
    await assert.doesNotReject(entry.action(machine))
    const malformed = createUoaSmsRuntime(env, {
      fetchImpl: async () => Response.json({ ...entry.value, extra: true }) })!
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

test('machine attachment checks the original paid class, amount, owner and phone before and after attach', async () => {
  const terms = { quoteId: 'accepted', country: 'CZ', numberType: 'national' as const,
    amount: '1.23', currency: 'EUR', phoneNumber: '+420910000123' }
  const input = { resourceId, providerSid: 'PN' + 'b'.repeat(32), accountSid: 'AC' + 'a'.repeat(32),
    externalOrganizationId: 'external-org', terms }
  const scope = { organisation_id: 'external-org', country: 'CZ', direction: 'monthly', number_type: 'national',
    destination: null, carrier: null, mcc: null, mnc: null }
  const quote = { id: 'accepted', amount: terms.amount, currency: terms.currency, expires_at: '2000-01-01T00:00:00Z',
    scope, rate_basis: 'monthly_number' }
  const original = { resource_id: resourceId, organisation_id: 'external-org', phone_number: terms.phoneNumber,
    acquisition_authorized: true, checkout_url: null, disabled_reason: null, quote }
  for (const mutate of [{}, { quote: { ...quote, amount: '1.24' } }, { quote: { ...quote, scope: { ...scope, number_type: 'local' } } },
    { organisation_id: 'foreign-org' }, { phone_number: '+420910000456' }]) {
    let posts = 0
    const machine = createUoaSmsRuntime(env, { fetchImpl: async () =>
      Response.json({ ...original, state: ++posts === 1 ? 'paid' : 'active', ...mutate }) })!
    if (Object.keys(mutate).length) { await assert.rejects(machine.attachNumber(input)); assert.equal(posts, 1) }
    else { await machine.attachNumber(input); assert.equal(posts, 2) }
  }
  let posts = 0
  const machine = createUoaSmsRuntime(env, { fetchImpl: async () => Response.json(++posts === 1
    ? { ...original, state: 'paid' } : { ...original, state: 'active', quote: { ...quote, amount: '3' } }) })!
  await assert.rejects(machine.attachNumber({ ...input, terms: { ...terms, amount: undefined, currency: undefined } }))
  assert.equal(posts, 2)
})

test('delegated reservation verifies the class of the grant-funded sender before reserving', async () => {
  const scope = { grantId: 'grant', delegateId: 'delegate', organizationId: 'external-org',
    teamId: 'external-team', userId: 'external-user' }
  const binding = { dispatchId: resourceId, fingerprint: 'f'.repeat(64), resourceId, allocationId: resourceId,
    accountSid: 'AC' + 'a'.repeat(32), from: '+420910000123', to: '+447700900123', teamId: 'team',
    numberType: 'national' as const, maxSegments: 1, grantId: scope.grantId, delegateId: scope.delegateId }
  for (const numberType of ['national', 'local', 'mobile']) {
    let reserved = false
    const machine = createUoaSmsRuntime(env, { fetchImpl: async (url, init) => {
      const body = JSON.parse(String(init?.body))
      if (url.pathname.endsWith('/quotes')) {
        assert.deepEqual(body, { product: 'nessie', grant_id: scope.grantId, country: 'GB', destination: binding.to })
        return Response.json({ id: 'bound', amount: '0.03', currency: 'USD', expires_at: new Date(Date.now() + 60000),
          rate_basis: numberType === 'mobile' ? 'maximum_mobile_carrier' : 'maximum_number_carrier',
          scope: { organisation_id: scope.organizationId, direction: 'outbound', number_type: numberType,
            destination: binding.to, country: 'GB', carrier: null, mcc: null, mnc: null } })
      }
      reserved = true
      return Response.json({ dispatch_id: binding.dispatchId, reservation_id: 'reservation', state: 'reserved',
        dispatch_token: null, reserved_credits: '1', consumed_credits: null, message_sid: null })
    } })!
    if (numberType === 'national') await machine.reserveDelegated(binding, scope, 'GB')
    else await assert.rejects(machine.reserveDelegated(binding, scope, 'GB'))
    assert.equal(reserved, numberType === 'national')
  }
})
