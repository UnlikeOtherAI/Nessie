import assert from 'node:assert/strict'
import { generateKeyPairSync } from 'node:crypto'
import test from 'node:test'
import { createKelpieHostSession } from '../src/services/kelpie-host-session.js'
import type { UoaOrgRequestDeps } from '@nessie/runtime'

const pair = generateKeyPairSync('rsa', { modulusLength: 2048 })
const env = { UOA_BASE_URL: 'https://uoa.example.test', UOA_DOMAIN: 'api.nessie.example.test',
  UOA_CLIENT_SECRET: 'host-session-test-only', UOA_CONFIG_URL: 'https://api.nessie.example.test/config.jwt',
  UOA_CONFIG_JWT_KID: 'host-test', UOA_CONFIG_JWT_PRIVATE_KEY_B64:
    Buffer.from(pair.privateKey.export({ format: 'pem', type: 'pkcs8' })).toString('base64'),
  KELPIE_CONNECT_RESOURCE: 'https://api.nessie.example.test/api/kelpie/connect' }
const identity = { subject: 'person-1', organizationId: 'org-1', teamId: 'team-1', tokenVersion: 2,
  assuranceCredentialId: 'c51c089c-27cc-4cec-a20a-4ebfe4edb7b2' }
const grant = () => ({ access_token: 'short-lived-uoa-grant', token_type: 'Bearer', expires_in: 120,
  sub: identity.subject, issuer: env.UOA_BASE_URL })
const decode = (jwt: string): Record<string, unknown> => JSON.parse(Buffer.from(jwt.split('.')[1], 'base64url').toString())
const deps = (value: unknown = grant(), status = 200): UoaOrgRequestDeps => ({
  resolveHost: async () => ['8.8.8.8'],
  assuranceResolver: async scope => {
    assert.equal(scope.assuranceCredentialId, identity.assuranceCredentialId)
    assert.equal(scope.subject, identity.subject)
    return 'original-confidential-assurance-reference'
  },
  fetchImpl: (async (url: URL | string, init?: RequestInit) => {
    const target = new URL(url)
    assert.equal(target.pathname, '/org/me/kelpie/session')
    assert.equal(target.searchParams.get('domain'), env.UOA_DOMAIN)
    assert.equal(target.searchParams.get('config_url'), env.UOA_CONFIG_URL)
    assert.equal(init?.method, 'POST')
    assert.equal(init?.body, '{}')
    const assertion = new Headers(init?.headers).get('x-uoa-subject-assertion')
    assert.ok(assertion)
    const claims = decode(assertion)
    assert.equal(claims.assurance_ref, 'original-confidential-assurance-reference')
    assert.equal(claims.sub, identity.subject)
    assert.equal(claims.aud, env.UOA_BASE_URL + '/org')
    assert.deepEqual(claims.active, { orgId: identity.organizationId, teamId: identity.teamId })
    assert.equal(claims.tv, identity.tokenVersion)
    return new Response(JSON.stringify(value), { status })
  }) as never,
})
test('derives only scoped access from the current original proof, with a conservative expiry and stable session fence', async () => {
  const now = 1_000_000
  const result = await createKelpieHostSession(identity, { ...deps(), now: () => now }, env)
  assert.equal(result.subject, identity.subject)
  assert.equal(result.accessToken, 'short-lived-uoa-grant')
  assert.equal(result.expiresAt, now + 120_000)
  assert.equal(result.session, (await createKelpieHostSession(identity, deps(), env)).session)
  assert.equal(result.resource, env.KELPIE_CONNECT_RESOURCE)
  assert.equal('refreshToken' in result, false)
  assert.equal('assuranceReference' in result, false)
})
test('refuses unsigned-out or legacy identity before any egress', async () => {
  const fail = { fetchImpl: async () => { throw new Error('must not send') } } as UoaOrgRequestDeps
  for (const value of [undefined, { ...identity, tokenVersion: null }, { ...identity, assuranceCredentialId: undefined }]) {
    await assert.rejects(createKelpieHostSession(value, fail, env), /Sign in to Nessie/)
  }
})
test('pins the UOA subject, issuer and bounded grant contract', async () => {
  for (const value of [{ ...grant(), sub: 'another-person' }, { ...grant(), issuer: 'https://other.example.test' },
    { ...grant(), expires_in: 121 }, { ...grant(), token_type: 'Other' }, { ...grant(), refresh_token: 'forbidden' }]) {
    await assert.rejects(createKelpieHostSession(identity, deps(value), env), /temporarily unavailable/)
  }
})
test('preserves sign-in refusals and retryable outages without manufacturing authority', async () => {
  for (const status of [401, 403]) {
    await assert.rejects(createKelpieHostSession(identity, deps({}, status), env), /Sign in to Nessie/)
  }
  for (const status of [429, 500, 503]) {
    await assert.rejects(createKelpieHostSession(identity, deps({}, status), env), /temporarily unavailable/)
  }
})
