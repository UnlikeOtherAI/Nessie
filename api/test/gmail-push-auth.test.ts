import assert from 'node:assert/strict'
import { generateKeyPairSync, sign } from 'node:crypto'
import { test } from 'node:test'
import { createGmailPushVerifier } from '../src/services/gmail-push-auth.js'

const audience = 'https://api.example.test/api/comms/webhooks/google'
const serviceAccount = 'mail-push@example.iam.gserviceaccount.com'
const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
const key = { ...publicKey.export({ format: 'jwk' }), kid: 'good' }
const token = (kid = 'good', override: Record<string, unknown> = {}) => {
  const head = Buffer.from(JSON.stringify({ alg: 'RS256', kid })).toString('base64url')
  const body = Buffer.from(JSON.stringify({ iss: 'https://accounts.google.com', aud: audience,
    email: serviceAccount, email_verified: true, iat: 1000, exp: 2000, ...override })).toString('base64url')
  return `Bearer ${head}.${body}.${sign('RSA-SHA256', Buffer.from(`${head}.${body}`), privateKey).toString('base64url')}`
}

test('Google push requires signed exact audience, verified push identity and unexpired claims', async () => {
  const verify = createGmailPushVerifier({ audience, serviceAccount, now: () => 1_500_000,
    fetch: (async () => ({ ok: true, json: async () => ({ keys: [key] }) })) as typeof fetch })
  assert.equal(await verify(token()), true)
  for (const claims of [{ aud: 'wrong' }, { email: 'wrong' }, { email_verified: false }, { exp: 1400 }, { iat: 1600 }]) {
    assert.equal(await verify(token('good', claims)), false)
  }
  const altered = token().split('.')
  const signature = Buffer.from(altered[2]!, 'base64url')
  signature[0] = signature[0]! ^ 1
  altered[2] = signature.toString('base64url')
  assert.equal(await verify(altered.join('.')), false)
  assert.equal(await verify(undefined), false)
})

test('unknown keys and failed JWKS responses cannot force repeated outbound fetches; rotation recovers', async () => {
  let now = 1_500_000
  let calls = 0
  let fail = true
  const verify = createGmailPushVerifier({ audience, serviceAccount, now: () => now,
    fetch: (async () => { calls += 1; if (fail) throw new Error('offline')
      return { ok: true, json: async () => ({ keys: [key] }) } }) as typeof fetch })
  for (let i = 0; i < 8; i += 1) assert.equal(await verify(token('unknown')), false)
  assert.equal(calls, 1)
  now += 60_000; fail = false
  assert.equal(await verify(token()), true)
  for (let i = 0; i < 8; i += 1) assert.equal(await verify(token('unknown')), false)
  assert.equal(calls, 2)
  now += 5 * 60_000; fail = true
  assert.equal(await verify(token()), false)
  assert.equal(await verify(token()), false, 'expired signing keys cannot be reused during upstream backoff')
  assert.equal(calls, 3)
})
