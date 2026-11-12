import assert from 'node:assert/strict'
import test from 'node:test'
import { TelephoneProfileSchema, TelephoneProfileReadSchema, TelephoneProfileChallengeSchema } from '../voice.js'

test('telephone public schemas accept canonical profiles but reject provider delivery secrets', () => {
  const profile = { phone: { number: '+447700900123', pendingNumber: null,
    verifiedAt: '2026-11-12T10:00:00.000Z', visibility: 'private' } }
  assert.deepEqual(TelephoneProfileSchema.parse(profile), profile)
  assert.equal(TelephoneProfileReadSchema.parse({ ...profile, canVerify: true }).canVerify, true)
  assert.equal(TelephoneProfileSchema.safeParse({ phone: { ...profile.phone, number: 'not a number' } }).success, false)
  const challenge = { challengeId: '00000000-0000-4000-8000-000000000001', expiresAt: '2026-11-12T10:10:00.000Z' }
  assert.deepEqual(TelephoneProfileChallengeSchema.parse(challenge), challenge)
  assert.equal(TelephoneProfileChallengeSchema.safeParse({ ...challenge,
    delivery: { number: '+447700900123', code: '123456' } }).success, false)
})
