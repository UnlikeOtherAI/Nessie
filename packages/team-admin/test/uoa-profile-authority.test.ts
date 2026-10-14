import assert from 'node:assert/strict'
import { generateKeyPairSync } from 'node:crypto'
import test from 'node:test'
import type { PinnedFetch } from '@nessie/runtime'
import { readUoaHistoricalDisplay, readUoaSelfProfile, updateUoaSelfProfile } from '../src/uoa-profile-authority.js'
import { UoaRosterRejectedError, UoaRosterUnavailableError } from '../src/uoa-org-request.js'
import { UoaRosterIdentityError } from '../src/uoa-org-roster.js'

const key = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ format: 'pem', type: 'pkcs8' })
const identity = { subject: 'person', organizationId: 'org-a', teamId: 'team-a', tokenVersion: 7 }
const profile = { id: 'person', email: 'current@example.test', name: 'Current name',
  pronouns_preset: null, pronouns_custom: null, pronouns_display: null,
  avatar_url: 'https://uoa.test/profile/me/avatar', avatar_image_url: 'https://uoa.test/profile/me/avatar',
  twofa_enabled: false, created_at: '2026-01-01T00:00:00.000Z' }

const withEnvironment = async (run: () => Promise<void>): Promise<void> => {
  const environment = { UOA_BASE_URL: 'https://uoa.test', UOA_CLIENT_SECRET: 'synthetic-profile-test-secret',
    UOA_CONFIG_JWT_KID: 'profile-test', UOA_CONFIG_JWT_PRIVATE_KEY_B64: Buffer.from(key).toString('base64'),
    UOA_CONFIG_URL: 'https://nessie.test/uoa/config.jwt', UOA_DOMAIN: 'nessie.test',
    UOA_JWKS_URL: 'https://nessie.test/.well-known/jwks.json', UOA_REDIRECT_URL: 'https://nessie.test/auth/callback' }
  const previous = Object.fromEntries(Object.keys(environment).map((name) => [name, process.env[name]]))
  Object.assign(process.env, environment)
  try { await run() } finally {
    for (const [name, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[name]
      else process.env[name] = value
    }
  }
}
const json = (value: unknown, status = 200) => new Response(JSON.stringify(value),
  { status, headers: { 'content-type': 'application/json' } })

test('self read/patch keep original subject/team/epoch and expose only the canonical contract', async () => {
  await withEnvironment(async () => {
    const calls: string[] = []
    const deps = { resolveHost: async () => ['93.184.216.34'],
      fetchImpl: (async (url: URL, init: RequestInit) => {
        assert.equal(url.pathname, '/profile/me')
        assert.equal(url.searchParams.get('domain'), 'nessie.test')
        const assertion = new Headers(init.headers).get('x-uoa-subject-assertion')
        assert.ok(assertion, 'a domain-only bearer can never become self authority')
        const claims = JSON.parse(Buffer.from(assertion.split('.')[1]!, 'base64url').toString())
        assert.equal(claims.sub, identity.subject)
        assert.equal(claims.tv, identity.tokenVersion)
        assert.deepEqual(claims.active, { orgId: identity.organizationId, teamId: identity.teamId })
        calls.push(init.method ?? 'GET')
        if (init.method === 'PATCH') assert.deepEqual(JSON.parse(String(init.body)), { name: 'New name' })
        return json({ ...profile, name: init.method === 'PATCH' ? 'New name' : profile.name,
          password_hash: 'never-retained' })
      }) as PinnedFetch }
    const read = await readUoaSelfProfile(identity, deps)
    assert.equal(read.email, 'current@example.test')
    assert.equal(Object.hasOwn(read, 'password_hash'), false)
    assert.equal((await updateUoaSelfProfile(identity, { name: ' New name ' }, deps)).name, 'New name')
    await assert.rejects(async () => updateUoaSelfProfile(identity, { email: 'changed@example.test' } as never, deps))
    assert.deepEqual(calls, ['GET', 'PATCH'], 'unsupported email mutation must not reach the provider')
  })
})

test('self mismatch and another original organisation never become a fallback profile', async () => {
  await withEnvironment(async () => {
    const deps = { resolveHost: async () => ['93.184.216.34'],
      fetchImpl: (async () => json({ ...profile, id: 'someone-else' })) as PinnedFetch }
    await assert.rejects(readUoaSelfProfile(identity, deps), UoaRosterUnavailableError)
    await assert.rejects(readUoaHistoricalDisplay({ externalOrgId: 'org-b', subject: 'person', identity }, {
      ...deps, fetchImpl: (async () => assert.fail('a cross-org display read must not reach UOA')) as PinnedFetch,
    }), UoaRosterIdentityError)
  })
})

test('exact-org history preserves neutral tombstones and propagates unknown/outage without stored names', async () => {
  await withEnvironment(async () => {
    let status = 200
    const deps = { resolveHost: async () => ['93.184.216.34'],
      fetchImpl: (async (url: URL) => {
        assert.equal(url.pathname, '/org/organisations/org-a/users/former/display')
        return json({ id: 'former', name: 'Former member', deleted: false, email: 'not-a-display-field@test.local' }, status)
      }) as PinnedFetch }
    const input = { externalOrgId: 'org-a', subject: 'former', identity }
    assert.deepEqual(await readUoaHistoricalDisplay(input, deps), { id: 'former', name: 'Former member', deleted: false })
    status = 404
    await assert.rejects(readUoaHistoricalDisplay(input, deps), UoaRosterRejectedError)
    status = 503
    await assert.rejects(readUoaHistoricalDisplay(input, deps), UoaRosterUnavailableError)
  })
})

test('an active nameless display is canonical and wrong-subject responses fail closed', async () => {
  await withEnvironment(async () => {
    let subject = 'person'
    const deps = { resolveHost: async () => ['93.184.216.34'],
      fetchImpl: (async () => json({ id: subject, name: null, deleted: false,
        email: 'must-not-leak@example.test', password_hash: 'must-not-leak', twofa_secret: 'must-not-leak' })) as PinnedFetch }
    const input = { externalOrgId: 'org-a', subject: 'person', identity }
    assert.deepEqual(await readUoaHistoricalDisplay(input, deps), { id: 'person', name: null, deleted: false })
    subject = 'another-person'
    await assert.rejects(readUoaHistoricalDisplay(input, deps), UoaRosterUnavailableError)
  })
})
