import assert from 'node:assert/strict'
import { createHash, generateKeyPairSync, verify } from 'node:crypto'
import test from 'node:test'
import { createTelephoneSmsAdmission } from '../src/telephone-sms-admission.js'

const keys = generateKeyPairSync('rsa', { modulusLength: 2048 })
const settings = { actorIssuer: 'https://nessie.test', actorKey: keys.privateKey, actorKeyId: 'fixture',
  appKey: `uoa_app_${'p'.repeat(32)}`, baseUrl: 'https://1.1.1.1' }
const input = { organizationId: '11111111-1111-4111-8111-111111111111',
  teamId: '22222222-2222-4222-8222-222222222222', accountSid: `AC${'a'.repeat(32)}`,
  messageSid: `SM${'b'.repeat(32)}`, number: '+447700900001', ownerSubject: 'owner' }
const admitted = () => ({ status: 'admitted', authentication: 'none', eligibility: 'verified_team_number',
  subject: 'sender', tokenVersion: 2, organisationId: input.organizationId, teamId: input.teamId,
  accountSid: input.accountSid, messageSid: input.messageSid, ownerActive: true,
  issuedAt: new Date().toISOString(), expiresAt: new Date(Date.now() + 45_000).toISOString() })

test('shared SMS admission binds exact receipt, owner and team without asserting a user principal', async () => {
  let assertion = ''
  const admit = createTelephoneSmsAdmission(settings, { fetchImpl: async (_url, init) => {
    const headers = new Headers(init.headers)
    assert.equal(headers.get('X-UOA-Actor'), null)
    assertion = headers.get('X-UOA-Service-Assertion')!
    assert.deepEqual(JSON.parse(String(init.body)), { number: input.number })
    return Response.json(admitted())
  } })
  assert.equal((await admit(input)).status, 'admitted')
  const [header, payload, signature] = assertion.split('.')
  const claims = JSON.parse(Buffer.from(payload!, 'base64url').toString())
  assert.equal(claims.sub, undefined)
  assert.equal(claims.team_id, input.teamId)
  assert.equal(claims.owner_subject, input.ownerSubject)
  assert.equal(claims.message_sid, input.messageSid)
  assert.equal(claims.number_digest, createHash('sha256').update(input.number).digest('hex'))
  assert.equal(verify('RSA-SHA256', Buffer.from(`${header}.${payload}`), keys.publicKey,
    Buffer.from(signature!, 'base64url')), true)
})

test('shared SMS admission refuses stale, other-team, changed-message and inactive-owner receipts', async () => {
  for (const override of [{ expiresAt: new Date(0).toISOString() }, { teamId: input.organizationId },
    { messageSid: `SM${'c'.repeat(32)}` }, { ownerActive: undefined }]) {
    const admit = createTelephoneSmsAdmission(settings, { fetchImpl: async () => Response.json({
      ...admitted(), ...override,
    }) })
    await assert.rejects(admit(input), { code: 'UOA_SMS_ADMISSION_INVALID' })
  }
})

test('rechecking the same SMS observes factor revocation rather than replaying cached eligibility', async () => {
  let calls = 0
  const admit = createTelephoneSmsAdmission(settings, { fetchImpl: async () => {
    calls++
    return Response.json(calls === 1 ? admitted() : { status: 'no_match', authentication: 'none' })
  } })
  assert.equal((await admit(input)).status, 'admitted')
  assert.equal((await admit(input)).status, 'no_match')
})
