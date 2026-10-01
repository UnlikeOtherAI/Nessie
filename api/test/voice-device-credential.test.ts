import assert from 'node:assert/strict'
import test from 'node:test'

import { hashVoiceCredential, isVoiceCredentialToken,
  VOICE_CREDENTIAL_PREFIX } from '../src/services/voice/voice-device-credential.js'

// Admission, renewal races and route scopes use the genuine native fixture in
// original-voice-device.actual-postgres.test.ts. These are structural token checks.

test('the credential is recognisable without being verified', () => {
  // The auth hook has to pick a verifier before it can trust anything, so the
  // discriminator lives in the token's shape. A session JWT is three
  // dot-joined base64url segments and cannot collide with this.
  assert.ok(isVoiceCredentialToken(`${VOICE_CREDENTIAL_PREFIX}abc`))
  assert.equal(isVoiceCredentialToken('eyJhbGciOi.eyJzdWIi.c2ln'), false)
  assert.equal(isVoiceCredentialToken(''), false)
})

test('the token is never recoverable from what is stored', () => {
  const digest = hashVoiceCredential(`${VOICE_CREDENTIAL_PREFIX}secret`)
  assert.match(digest, /^[0-9a-f]{64}$/u)
  assert.ok(!digest.includes('secret'))
})
