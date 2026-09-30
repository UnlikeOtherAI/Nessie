import assert from 'node:assert/strict'
import test from 'node:test'
import { createHmac } from 'node:crypto'

import {
  issueSessionToken,
  verifySessionToken,
} from '../src/auth/session.js'

const secret = 'session-uoa-proof-test-secret'
const base = {
  org: '00000000-0000-4000-8000-000000000001',
  proj: '00000000-0000-4000-8000-000000000002',
  providerId: 'uoa',
  providerType: 'uoa' as const,
  roles: ['member'],
  sg: '0',
  tv: 0,
  sub: '00000000-0000-4000-8000-000000000003',
  team: '00000000-0000-4000-8000-000000000004',
}
const identity = {
  organizationId: 'uoa-org',
  subject: 'uoa-user',
  teamId: 'uoa-team',
  tokenVersion: 7,
} as const

test('round-trips the exact immutable UOA login proof in a Nessie session', () => {
  const issued = issueSessionToken(
    { ...base, uoaIdentity: identity },
    secret,
    300,
  )
  const verified = verifySessionToken(issued.token, secret)

  assert.equal(verified.ok, true)
  if (!verified.ok) return
  assert.deepEqual(verified.claims.uoaIdentity, identity)
})

const signedClaims = (claims: Record<string, unknown>, header = { alg: 'HS256', typ: 'JWT' }): string => {
  const value = [header, claims].map((entry) => Buffer.from(JSON.stringify(entry)).toString('base64url')).join('.')
  return `${value}.${createHmac('sha256', secret).update(value).digest('base64url')}`
}
const validClaims = () => issueSessionToken({ ...base, uoaIdentity: identity }, secret, 300).claims

test('requires strict original SID, selected generation and subject version', () => {
  for (const field of ['sid', 'sg', 'tv', 'exp', 'iat', 'team', 'org', 'sub', 'uoaIdentity']) {
    const claims = { ...validClaims() } as Record<string, unknown>
    delete claims[field]
    assert.equal(verifySessionToken(signedClaims(claims), secret).ok, false, field)
  }
  for (const changes of [{ sg: '-1' }, { sg: '01' }, { sg: '9223372036854775808' }, { tv: -1 },
    { tv: 1.5 }, { sid: 'absent' }, { exp: 'forever' }, { extraAuthority: 'owner' },
    { uoaIdentity: { ...identity, tokenVersion: null } }, { uoaIdentity: { ...identity, tokenVersion: -1 } },
    { providerType: 'local-bootstrap', uoaIdentity: identity }]) {
    assert.equal(verifySessionToken(signedClaims({ ...validClaims(), ...changes }), secret).ok, false)
  }
})

test('rejects extra segments and signed algorithm substitutions', () => {
  const claims = validClaims()
  assert.equal(verifySessionToken(`${signedClaims(claims)}.ignored`, secret).ok, false)
  assert.equal(verifySessionToken(signedClaims(claims, { alg: 'none', typ: 'JWT' }), secret).ok, false)
  assert.equal(verifySessionToken(signedClaims(claims, { alg: 'HS512', typ: 'JWT' }), secret).ok, false)
})

test('the issuer refuses incomplete authority instead of inventing a generation', () => {
  const missing = { ...base } as Record<string, unknown>
  delete missing.sg
  assert.throws(() => issueSessionToken(missing as never, secret, 300))
  assert.throws(() => issueSessionToken({ ...base, uoaIdentity: { ...identity, tokenVersion: -1 } }, secret, 300))
})
