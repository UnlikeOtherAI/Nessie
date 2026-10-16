import assert from 'node:assert/strict'
import { createHmac, randomUUID } from 'node:crypto'
import test from 'node:test'

import { issueSessionToken, verifySessionToken, verifySessionTokenForLogout } from '../src/auth/session.js'

const secret = 'session-compatibility-český-🔑'
const base = {
  org: 'org', proj: 'project', team: 'team', sub: 'user',
  providerId: 'local', providerType: 'local-bootstrap' as const, roles: ['member'],
}
const signed = (claims: Record<string, unknown>, header: unknown = { alg: 'HS256', typ: 'JWT' }) => {
  const body = [header, claims].map((value) => Buffer.from(JSON.stringify(value)).toString('base64url')).join('.')
  return `${body}.${createHmac('sha256', secret).update(body).digest('base64url')}`
}
const claims = () => ({ ...base, sid: 'existing-session', iat: Math.floor(Date.now() / 1000),
  exp: Math.floor(Date.now() / 1000) + 3600 })
const invalid = { ok: false, code: 'TOKEN_INVALID', message: 'Invalid session token' }

test('existing UTF-8 HMAC sessions remain valid and newly issued tokens preserve their signed bytes', async () => {
  const original = claims()
  assert.deepEqual(await (await verifySessionToken(signed(original), secret)), { ok: true, claims: original })
  const issued = await (await issueSessionToken({ ...base, tv: 4, pv: '123' }, secret, 3600, 'stable-session'))
  assert.equal(issued.token, signed(issued.claims))
  assert.equal(issued.sessionId, 'stable-session')
  assert.equal(issued.expiresAt, new Date(issued.claims.exp * 1000).toISOString())
  assert.deepEqual(await (await verifySessionToken(issued.token, secret)), { ok: true, claims: issued.claims })
})

test('session headers, compact segments and signatures are authenticated under HS256 only', async () => {
  const valid = signed(claims())
  const variants = [
    `${valid}.extra`, valid.split('.').slice(0, 2).join('.'), `.${valid.split('.').slice(1).join('.')}`,
    `${valid.slice(0, -5)}wrong`,
    ...[null, {}, { alg: 'none', typ: 'JWT' }, { alg: 'HS384', typ: 'JWT' },
      { alg: 'HS256', typ: 'other' }, { alg: 'HS256' },
      { alg: 'HS256', typ: 'JWT', crit: ['unknown'], unknown: true },
      { alg: 'HS256', typ: 'JWT', b64: false }].map((header) => signed(claims(), header)),
  ]
  for (const token of variants) {
    assert.deepEqual(await (await verifySessionToken(token, secret)), invalid)
    assert.deepEqual(await (await verifySessionTokenForLogout(token, secret)), invalid)
  }
  assert.deepEqual(await (await verifySessionToken(valid, 'different-secret')), invalid)
})

test('sessions require typed finite claims and a valid optional revocation generation', async () => {
  const malformed: Record<string, unknown>[] = []
  for (const field of ['exp', 'iat', 'org', 'proj', 'providerId', 'providerType', 'roles', 'sid', 'sub', 'team']) {
    const value: Record<string, unknown> = claims()
    delete value[field]
    malformed.push(value)
  }
  for (const override of [
    { exp: '9999999999' }, { exp: null }, { iat: '1' }, { iat: Infinity }, { roles: 'owner' },
    { roles: [1] }, { org: '' }, { sid: 12 }, { providerType: 'unknown' },
    { tv: -1 }, { tv: 1.5 }, { tv: '0' }, { tv: Number.MAX_SAFE_INTEGER + 1 }, { pv: 1 },
  ]) malformed.push({ ...claims(), ...override })
  for (const value of malformed) {
    assert.deepEqual(await (await verifySessionToken(signed(value), secret)), invalid)
    assert.deepEqual(await (await verifySessionTokenForLogout(signed(value), secret)), invalid)
  }
})

test('logout authenticates signed expired claims without accepting invalid signatures or malformed identities', async () => {
  const expired = { ...claims(), exp: 1 }
  const token = signed(expired)
  assert.deepEqual(await (await verifySessionToken(token, secret)), {
    ok: false, code: 'TOKEN_EXPIRED', message: 'Session expired',
  })
  assert.deepEqual(await (await verifySessionTokenForLogout(token, secret)), { ok: true, claims: expired })
  assert.deepEqual(await (await verifySessionTokenForLogout(token, 'wrong-secret')), invalid)
  assert.deepEqual(await (await verifySessionTokenForLogout(signed({ ...expired, sid: '' }), secret)), invalid)
  assert.deepEqual(await (await verifySessionToken(signed({ ...claims(), nbf: claims().exp }), secret)), invalid)
})

test('concurrent issue and verification reuse one imported key per configured secret', async (t) => {
  const originalImport = crypto.subtle.importKey.bind(crypto.subtle)
  const mock = t.mock.method(crypto.subtle, 'importKey', originalImport)
  const freshSecret = randomUUID()
  const issued = await Promise.all(Array.from({ length: 8 }, async () => (await issueSessionToken(base, freshSecret, 60))))
  const results = await Promise.all(issued.map(async (value) => (await verifySessionToken(value.token, freshSecret))))
  assert.ok(results.every((result) => result.ok))
  assert.equal(mock.mock.callCount(), 1)
})
