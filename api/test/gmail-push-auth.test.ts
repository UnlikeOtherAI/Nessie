import assert from 'node:assert/strict'
import { generateKeyPairSync, sign } from 'node:crypto'
import { test } from 'node:test'
import { createGmailPushVerifier } from '../src/services/gmail-push-auth.js'

const audience = 'https://api.example.test/api/comms/webhooks/google'
const serviceAccount = 'mail-push@example.iam.gserviceaccount.com'
const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
const key = { ...publicKey.export({ format: 'jwk' }), kid: 'good' }
const token = (kid = 'good', override: Record<string, unknown> = {}, header: Record<string, unknown> = {}) => {
  const head = Buffer.from(JSON.stringify({ alg: 'RS256', kid, ...header })).toString('base64url')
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

test('Google claims and protected headers fail closed, with no token-directed key URL', async () => {
  const urls: string[] = []
  const verify = createGmailPushVerifier({ audience, serviceAccount, now: () => 1_500_000,
    fetch: (async (url: string, options: RequestInit) => {
      urls.push(url)
      assert.equal(options.redirect, 'error')
      assert.ok(options.signal instanceof AbortSignal)
      return { ok: true, json: async () => ({ keys: [key] }) }
    }) as typeof fetch })
  assert.equal(await verify(token('good', { iss: 'accounts.google.com', iat: 1560 })), true)
  for (const override of [{ iss: 'https://evil.test' }, { aud: [audience] }, { exp: null }, { exp: '2000' },
    { exp: Infinity }, { iat: null }, { iat: '1000' }, { iat: 1561 }, { nbf: 1600 }, { email_verified: 'true' }]) {
    assert.equal(await verify(token('good', override)), false)
  }
  for (const header of [{ alg: 'none' }, { alg: 'HS256' }, { typ: 'other' }, { b64: false },
    { crit: ['unknown'], unknown: true }, { kid: 123 }]) assert.equal(await verify(token('good', {}, header)), false)
  assert.equal(await verify(`${token()}.extra`), false)
  assert.equal(await verify(token('good', {}, { jku: 'https://evil.test/keys' })), true)
  assert.deepEqual(urls, ['https://www.googleapis.com/oauth2/v3/certs'])
})

test('Google keys are imported once per cache refresh and concurrent fetches coalesce', async (t) => {
  const originalImport = crypto.subtle.importKey.bind(crypto.subtle)
  const mock = t.mock.method(crypto.subtle, 'importKey', originalImport)
  let calls = 0
  let release!: () => void
  const hold = new Promise<void>((resolve) => { release = resolve })
  const verify = createGmailPushVerifier({ audience, serviceAccount, now: () => 1_500_000,
    fetch: (async () => { calls += 1; await hold
      return { ok: true, json: async () => ({ keys: [key] }) } }) as typeof fetch })
  const first = verify(token())
  const second = verify(token())
  release()
  assert.deepEqual(await Promise.all([first, second]), [true, true])
  assert.equal(await verify(token()), true)
  assert.equal(calls, 1)
  assert.equal(mock.mock.callCount(), 1)
})

test('Google JWKS rejects oversized sets and never uses expired cached keys', async () => {
  let now = 1_500_000
  let oversized = false
  let calls = 0
  const verify = createGmailPushVerifier({ audience, serviceAccount, now: () => now,
    fetch: (async () => { calls += 1
      return { ok: true, json: async () => ({ keys: oversized ? Array(21).fill(key) : [key] }) }
    }) as typeof fetch })
  assert.equal(await verify(token()), true)
  oversized = true
  now += 5 * 60_000
  assert.equal(await verify(token()), false)
  assert.equal(await verify(token()), false)
  assert.equal(calls, 2)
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
