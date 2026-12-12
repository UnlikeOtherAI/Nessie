import assert from 'node:assert/strict'
import { createHash, verify } from 'node:crypto'
import test from 'node:test'
import { uoaTelephoneService } from '../src/services/voice/telephony/uoa-telephone-service.js'
import { env, generatedKey } from './uoa-billing-statement-fixtures.js'

const organizationId = '00000000-0000-4000-8000-000000000001'
const teamId = '00000000-0000-4000-8000-000000000002'
const callId = '00000000-0000-4000-8000-000000000003'
const number = '+447700900123'
const settings = { ...env,
  UOA_SMS_CUSTOMER_LIFECYCLE_APP_KEY_NESSIE: `uoa_app_${'p'.repeat(32)}` }

test('telephone lookup signs a call-scoped service request without a user principal', async () => {
  let signed = ''
  let body: unknown
  const service = uoaTelephoneService({ env: settings, now: () => 1_800_000_000,
    randomId: () => 'lookup-one', fetchImpl: async (url, init) => {
      assert.equal(url.toString(), 'https://1.1.1.1/apps/v1/nessie/phone-profile/lookup')
      const headers = new Headers(init.headers)
      assert.equal(headers.get('X-UOA-App-Key'), settings.UOA_SMS_CUSTOMER_LIFECYCLE_APP_KEY_NESSIE)
      assert.equal(headers.get('X-UOA-Actor'), null)
      signed = headers.get('X-UOA-Service-Assertion') ?? ''
      body = JSON.parse(String(init.body)) as unknown
      return Response.json({ match: { state: 'verified', subject: 'uoa-member',
        verifiedAt: '2026-10-21T12:00:00.000Z' }, authentication: 'none' })
    } })
  const result = await service.lookup({ organizationId, teamId, callId, number })
  assert.equal(result.match?.state, 'verified')
  assert.deepEqual(body, { number })
  const [header64, claims64, signature64] = signed.split('.')
  const header = JSON.parse(Buffer.from(header64, 'base64url').toString()) as Record<string, unknown>
  const claims = JSON.parse(Buffer.from(claims64, 'base64url').toString()) as Record<string, unknown>
  assert.equal(header.typ, 'uoa-telephone-routing+jwt')
  assert.equal(claims.purpose, 'telephone-routing')
  assert.equal(claims.call_id, callId)
  assert.equal(claims.number_digest, createHash('sha256').update(number).digest('hex'))
  assert.equal(claims.aud, 'https://1.1.1.1/apps/v1/nessie/phone-profile/lookup')
  assert.equal(claims.sub, undefined)
  assert.equal(claims.tv, undefined)
  assert.equal(claims.exp, 1_800_000_045)
  assert.equal(verify('RSA-SHA256', Buffer.from(`${header64}.${claims64}`),
    generatedKey.publicKey, Buffer.from(signature64, 'base64url')), true)
})

test('telephone lookup refuses a subject in pending and unrecognised service responses', async () => {
  const input = { organizationId, teamId, callId, number }
  const withResponse = (response: unknown) => uoaTelephoneService({ env: settings,
    fetchImpl: async () => Response.json(response) })
  await assert.rejects(withResponse({ match: { state: 'pending', subject: 'leaked' },
    authentication: 'none' }).lookup(input))
  await assert.rejects(withResponse({ match: null, authentication: 'telephone_sms' }).lookup(input))
})

test('registered caller admission is call-scoped and never claims current SMS possession', async () => {
  const now = Date.now()
  const service = uoaTelephoneService({ env: settings, fetchImpl: async (url, init) => {
    assert.equal(url.pathname, '/apps/v1/nessie/phone-profile/call-admission')
    const headers = new Headers(init.headers)
    assert.equal(headers.get('X-UOA-Actor'), null)
    const token = headers.get('X-UOA-Service-Assertion') ?? ''
    const claims = JSON.parse(Buffer.from(token.split('.')[1]!, 'base64url').toString()) as Record<string, unknown>
    assert.equal(claims.aud, url.toString())
    assert.equal(claims.purpose, 'telephone-routing')
    assert.equal(claims.sub, undefined)
    assert.deepEqual(JSON.parse(String(init.body)), { number })
    return Response.json({ status: 'admitted', authentication: 'registered_caller_id',
      assurance: 'registered_caller_id', possession_verified_this_call: false,
      subject: 'uoa-member', tokenVersion: 3, organisationId: organizationId,
      teamId, callId, issuedAt: new Date(now).toISOString(),
      expiresAt: new Date(now + 300_000).toISOString() })
  } })
  const result = await service.callAdmission({ organizationId, teamId, callId, number })
  assert.equal(result.status, 'admitted')
  if (result.status === 'admitted') assert.equal(result.possession_verified_this_call, false)
})

test('call proof SMS reserve carries only the challenge-bound physical dispatch', async () => {
  const challengeId = '00000000-0000-4000-8000-000000000004'
  const binding = { numberType: 'mobile' as const, dispatchId: challengeId, fingerprint: 'a'.repeat(64),
    resourceId: 'number-resource', allocationId: 'allocation-resource',
    accountSid: `AC${'b'.repeat(32)}`, from: '+447700900456', to: number,
    teamId, maxSegments: 1, grantId: null, delegateId: null }
  let body: Record<string, unknown> | null = null
  const service = uoaTelephoneService({ env: settings, fetchImpl: async (url, init) => {
    assert.equal(url.pathname, '/apps/v1/nessie/phone-profile/call-proof/reserve')
    const token = new Headers(init.headers).get('X-UOA-Service-Assertion') ?? ''
    const claims = JSON.parse(Buffer.from(token.split('.')[1]!, 'base64url').toString()) as Record<string, unknown>
    assert.equal(claims.aud, url.toString())
    assert.equal(claims.purpose, 'telephone-call-proof')
    assert.equal(claims.sub, undefined)
    body = JSON.parse(String(init.body)) as Record<string, unknown>
    return Response.json({ dispatch_id: challengeId, reservation_id: 'prepaid-reservation',
      state: 'reserved', dispatch_token: null, reserved_credits: '1.00',
      consumed_credits: null, message_sid: null })
  } })
  await service.reserveProofSms({ organizationId, teamId, callId, number, challengeId, binding })
  assert.deepEqual(body, { number, challengeId, dispatch_id: challengeId,
    request_fingerprint: binding.fingerprint, number_id: binding.resourceId,
    allocation_id: binding.allocationId, account_sid: binding.accountSid,
    from: binding.from, max_segments: 1 })
})
