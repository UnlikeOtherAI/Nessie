import assert from 'node:assert/strict'
import { generateKeyPairSync } from 'node:crypto'
import test from 'node:test'
import Fastify from 'fastify'
import type { PrismaClient } from '@prisma/client'

import { createUoaHumanAdmission, UoaOrgRequestRejectedError, type PinnedFetch } from '@nessie/runtime'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { loadSiteAgentAuthority } from '../src/services/site-agent-authority.js'
import { issueSessionToken } from '../src/auth/session.js'
import { createRequestAdmission, getAuthorizationToken } from '../src/services/request-admission.js'
import { authorizeUoaRequest } from '../src/services/uoa-request-authorization.js'

const privateKey = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({
  format: 'pem', type: 'pkcs8',
})
Object.assign(process.env, {
  UOA_BASE_URL: 'https://uoa.test',
  UOA_CLIENT_SECRET: 'test-client-secret',
  UOA_CONFIG_JWT_KID: 'test-kid',
  UOA_CONFIG_JWT_PRIVATE_KEY_B64: Buffer.from(privateKey).toString('base64'),
  UOA_CONFIG_URL: 'https://nessie.test/uoa/config.jwt',
  UOA_DOMAIN: 'nessie.test',
  UOA_JWKS_URL: 'https://nessie.test/.well-known/jwks.json',
  UOA_REDIRECT_URL: 'https://nessie.test/auth/callback',
})

const identity = { organizationId: 'org_acme', subject: 'alice', teamId: 'team_one', tokenVersion: 1 }
const json = (payload: unknown, status = 200) => new Response(JSON.stringify(payload), {
  status, headers: { 'content-type': 'application/json' },
})
const requestDeps = (fetchImpl: PinnedFetch) => ({
  fetchImpl, resolveHost: async () => ['93.184.216.34'],
})

test('the selected guest standing grants ordinary member authority', async () => {
  const result = await authorizeUoaRequest(identity.organizationId, identity, requestDeps(async () => json({
    org: { org_id: identity.organizationId, org_role: 'owner', teams: [identity.teamId],
      team_roles: { [identity.teamId]: 'guest' },
      team_directory: [{ teamId: identity.teamId, role: 'guest', guestInvitation: { inviteId: 'invite-1' } }] },
  })))
  assert.equal(result.status, 'allowed')
  if (result.status !== 'allowed') return
  assert.equal(result.role, 'member')
  assert.equal(result.guest?.standingId, 'invite-1')
})

test('page assistant admission resolves current session assurance through its app-owned custody', async () => {
  const currentIdentity = { ...identity, assuranceCredentialId: 'assistant-assurance' }
  const actor: AuthorizedActionContext = {
    actor: { actorType: 'user', actorId: 'user-one', roles: ['member'] },
    tenant: { organizationId: 'local-org', teamId: 'local-team' },
    actionContext: { requestId: 'assistant-request', sessionId: '78000000-0000-4000-8000-000000000010',
      uoaIdentity: currentIdentity },
  }
  const prisma = {
    refreshToken: { findFirst: async () => ({ id: 'active-refresh' }) },
    authSession: { findUnique: async () => ({ revokedAt: null }) },
    siteAgentInstallation: { findFirst: async () => ({ id: 'installation', publicId: 'public-installation',
      organizationId: 'local-org', teamId: 'local-team', agentId: 'helper' }) },
    team: { findFirst: async () => ({ externalOrgId: identity.organizationId, externalTeamId: identity.teamId,
      project: { organization: { externalOrgId: identity.organizationId } } }) },
  } as unknown as PrismaClient
  let reads = 0
  let signed = 0
  let revoked = false
  const transport = requestDeps((async (_url, init) => {
    reads += 1
    const assertion = new Headers(init?.headers).get('x-uoa-subject-assertion')!
    const payload = JSON.parse(Buffer.from(assertion.split('.')[1]!, 'base64url').toString())
    assert.equal(payload.assurance_ref, 'synthetic-assurance-proof')
    return json({ org: { org_id: identity.organizationId, org_role: 'member', teams: [identity.teamId],
      team_roles: { [identity.teamId]: 'member' } } })
  }) as PinnedFetch)
  const authorize: typeof authorizeUoaRequest = (org, who, options) =>
    authorizeUoaRequest(org, who, { ...transport, ...options })
  const deps = { prisma, pilot: { installationId: 'installation', origin: 'https://nessie.test' },
    ledgerRouted: true, ledgerIdentity: { requestHeaders: async () => { signed += 1; return {} } },
    authorize,
  }
  await assert.rejects(loadSiteAgentAuthority({ ...deps, actor }), { code: 'SITE_AGENT_UNAVAILABLE' })
  assert.equal(reads, 0, 'Missing custody must fail before any upstream read or billing delegation')
  assert.equal(signed, 0)
  const humanAuthority = createUoaHumanAdmission(prisma, { assuranceResolver: async (scope) => {
    assert.equal(scope.assuranceCredentialId, currentIdentity.assuranceCredentialId)
    assert.equal(scope.subject, identity.subject)
    assert.equal(scope.organizationId, identity.organizationId)
    assert.equal(scope.teamId, identity.teamId)
    if (revoked) throw new UoaOrgRequestRejectedError('UOA_ASSURANCE_REQUIRED', 403, 'SSO_TEAM_REAUTH_REQUIRED')
    return 'synthetic-assurance-proof'
  } })
  assert.equal((await loadSiteAgentAuthority({ ...deps, actor, humanAuthority })).canTeach, false)
  assert.equal(reads, 1)
  assert.equal(signed, 1)
  revoked = true
  await assert.rejects(loadSiteAgentAuthority({ ...deps, actor, humanAuthority }), { code: 'SITE_AGENT_SCOPE_REQUIRED' })
  assert.equal(reads, 1, 'Revoked custody must not reach UOA or reuse the previous admission')
  assert.equal(signed, 1)
})

test('org demotion uses a new signed UOA read on the very next request', async () => {
  let role = 'owner'
  let calls = 0
  const deps = requestDeps((async (url, init) => {
    calls += 1
    assert.equal(new URL(url).pathname, '/org/me')
    const headers = new Headers(init?.headers)
    assert.ok(headers.get('x-uoa-subject-assertion'))
    return json({ org: { org_id: 'org_acme', org_role: role, teams: ['team_one'],
      team_roles: { team_one: 'admin' } } })
  }) as PinnedFetch)

  assert.deepEqual(await authorizeUoaRequest('org_acme', identity, deps), {
    status: 'allowed', role: 'owner', teamRoles: { team_one: 'admin' }, externalTeamIds: ['team_one'],
  })
  role = 'member'
  assert.deepEqual(await authorizeUoaRequest('org_acme', identity, deps), {
    status: 'allowed', role: 'member', teamRoles: { team_one: 'admin' }, externalTeamIds: ['team_one'],
  })
  assert.equal(calls, 2)
})

test('a burst of concurrent requests from one session costs UOA one read', async () => {
  // A page mount or an event replay admits dozens of requests of the same
  // session in one instant; each used to send its own /org/me.
  let release!: () => void
  const released = new Promise<void>((resolve) => {
    release = resolve
  })
  let calls = 0
  const deps = requestDeps((async () => {
    calls += 1
    await released
    return json({ org: { org_id: 'org_acme', org_role: 'admin' } })
  }) as PinnedFetch)

  const burst = Array.from({ length: 30 }, () => authorizeUoaRequest('org_acme', identity, deps))
  release()

  for (const result of await Promise.all(burst)) {
    assert.deepEqual(result, { status: 'allowed', role: 'admin', teamRoles: {} })
  }
  assert.equal(calls, 1)
})

test('membership removal and deactivation reject a formerly authorized bearer', async () => {
  for (const status of [401, 403, 404]) {
    const deps = requestDeps((async () => json({ error: 'ACCESS_DENIED' }, status)) as PinnedFetch)
    assert.deepEqual(await authorizeUoaRequest('org_acme', identity, deps), {
      status: 'forbidden', authorityFailure: { kind: 'http', statusCode: status },
    })
  }
})

test('known authentication refusals remain forbidden at HTTP 400', async () => {
  for (const code of ['ACCESS_DENIED', 'INVALID_TOKEN', 'SUBJECT_REVOKED']) {
    const deps = requestDeps((async () => json({ code }, 400)) as PinnedFetch)
    assert.deepEqual(await authorizeUoaRequest('org_acme', identity, deps), {
      status: 'forbidden', authorityFailure: { kind: 'http', statusCode: 400, publicCode: code },
    })
  }
})

test('outages fail closed and a recovery is checked afresh', async () => {
  let status = 503
  const deps = requestDeps((async () => json({ org: { org_id: 'org_acme', org_role: 'admin' } }, status)) as PinnedFetch)
  assert.deepEqual(await authorizeUoaRequest('org_acme', identity, deps), {
    status: 'unavailable', authorityFailure: { kind: 'http', statusCode: 503 },
  })
  status = 200
  assert.deepEqual(await authorizeUoaRequest('org_acme', identity, deps), {
    status: 'allowed', role: 'admin', teamRoles: {},
  })
})

test('an isolated UOA 500 recovers with a live read and a later revocation remains forbidden', async () => {
  let calls = 0
  const deps = requestDeps(async () => {
    calls += 1
    return calls === 1 ? json({ code: 'CONFIG_FETCH_FAILED' }, 500)
      : calls === 2 ? json({ org: { org_id: identity.organizationId, org_role: 'admin', teams: [identity.teamId],
        team_roles: { [identity.teamId]: 'admin' } } })
        : json({ code: 'SUBJECT_REVOKED' }, 403)
  })
  assert.deepEqual(await authorizeUoaRequest(identity.organizationId, identity, deps), {
    status: 'allowed', role: 'admin', teamRoles: { [identity.teamId]: 'admin' }, externalTeamIds: [identity.teamId],
  })
  assert.deepEqual(await authorizeUoaRequest(identity.organizationId, identity, deps), {
    status: 'forbidden', authorityFailure: { kind: 'http', statusCode: 403, publicCode: 'SUBJECT_REVOKED' },
  })
  assert.equal(calls, 3)
})

test('config fetch failures and rate limits do not become membership revocations', async () => {
  for (const [status, payload] of [
    [400, { code: 'CONFIG_FETCH_FAILED' }],
    [400, { error: 'An error occurred' }],
    [408, { error: 'Request timed out' }],
    [429, { error: 'Too many requests' }],
  ] as const) {
    let recovering = false
    const deps = requestDeps((async () => recovering
      ? json({ org: { org_id: 'org_acme', org_role: 'member' } })
      : json(payload, status)) as PinnedFetch)
    assert.deepEqual(await authorizeUoaRequest('org_acme', identity, deps), {
      status: 'unavailable', authorityFailure: { kind: 'http', statusCode: status,
        ...('code' in payload ? { publicCode: payload.code } : {}) },
    })
    recovering = true
    assert.deepEqual(await authorizeUoaRequest('org_acme', identity, deps), {
      status: 'allowed', role: 'member', teamRoles: {},
    })
  }
})

test('HTTP admission denies integration failures with 503 while preserving authentication refusals', async (t) => {
  const id = '00000000-0000-4000-8000-000000000001'
  const secret = 'synthetic-admission-secret'
  const token = (await issueSessionToken({
    sub: id, org: id, proj: id, team: id, roles: ['member'],
    providerId: 'uoa', providerType: 'uoa', tv: 0, uoaIdentity: { ...identity, assuranceCredentialId: '00000000-0000-4000-8000-000000000002' },
  }, secret, 60)).token
  // Read-only fake: an attempt to rotate or revoke credentials fails the test.
  const prisma = {
    user: { findUnique: async () => ({ id, tokenVersion: 0, uoaSub: identity.subject }) },
    organization: { findUnique: async () => ({ externalOrgId: 'org_acme' }) },
    team: { findFirst: async () => ({ id }) },
    refreshToken: { findFirst: async () => ({ id: 'active-refresh-token' }) },
  } as unknown as PrismaClient
  let upstreamStatus = 400
  const deps = requestDeps((async () => json({ error: 'An error occurred' }, upstreamStatus)) as PinnedFetch)
  const admit = createRequestAdmission({
    authSecret: secret, getAuthorizationToken,
    isSessionRevokedById: async () => false, prisma,
    authorizeUoaRequest: (org, identity) => authorizeUoaRequest(org, identity, { ...deps, assuranceResolver: async () => 'negative-fixture-ref' }),
  })
  const app = Fastify()
  t.after(() => app.close())
  app.get('/api/auth/me', { config: { sessionAuthority: 'organization' } }, async (request, reply) => {
    assert.equal(await admit(request, reply), null)
    return reply
  })
  for (const status of [400, 408, 429, 401, 403, 404]) {
    upstreamStatus = status
    const response = await app.inject({ url: '/api/auth/me', headers: { authorization: `Bearer ${token}` } })
    const unavailable = [400, 408, 429].includes(status)
    assert.equal(response.statusCode, unavailable ? 503 : 403)
    assert.equal(response.json().error.code, unavailable ? 'UOA_AUTHORIZATION_UNAVAILABLE' : 'UOA_ACCESS_REVOKED')
    assert.equal(response.headers['set-cookie'], undefined)
  }
})

test('missing identity and cross-organisation credentials never reach UOA', async () => {
  const deps = requestDeps((async () => { throw new Error('must not call upstream') }) as PinnedFetch)
  assert.deepEqual(await authorizeUoaRequest('org_acme', undefined, deps), { status: 'forbidden' })
  assert.deepEqual(await authorizeUoaRequest('org_other', identity, deps), { status: 'forbidden' })
})

test('financial admission retains only an admitted actor team and never grants project or content scope', async (t) => {
  const id = '00000000-0000-4000-8000-000000000001'
  const secret = 'synthetic-financial-admission'
  const token = (await issueSessionToken({ sub: id, org: id, proj: id, team: id, roles: ['owner'],
    providerId: 'uoa', providerType: 'uoa', tv: 0,
    uoaIdentity: { ...identity, assuranceCredentialId: '00000000-0000-4000-8000-000000000002' },
  }, secret, 60)).token
  let selected = true
  const prisma = {
    user: { findUnique: async () => ({ id, tokenVersion: 0, uoaSub: identity.subject }) },
    organization: { findUnique: async () => ({ externalOrgId: identity.organizationId }) },
    team: { findFirst: async () => selected ? { id, externalTeamId: identity.teamId } : null },
    refreshToken: { findFirst: async () => ({ id: 'active-refresh' }) },
  } as unknown as PrismaClient
  const admit = createRequestAdmission({ authSecret: secret, getAuthorizationToken,
    isSessionRevokedById: async () => false, prisma,
    authorizeUoaRequest: async () => ({ status: 'allowed', role: selected ? 'member' : 'admin',
      externalTeamIds: selected ? [identity.teamId] : [], teamRoles: { [identity.teamId]: 'admin' } }),
  })
  const app = Fastify()
  t.after(() => app.close())
  app.get('/api/v1/billing-platform/billing/overview', { config: { sessionAuthority: 'billing' } }, async (request, reply) => {
    const state = await admit(request, reply)
    return state ? { tenant: state.actorContext.tenant, roles: state.actorContext.actor.roles } : reply
  })
  app.get('/api/content-probe', async (request, reply) => {
    const state = await admit(request, reply)
    return state ? { allowed: true } : reply
  })
  const headers = { authorization: `Bearer ${token}` }
  const teamManager = await app.inject({ url: '/api/v1/billing-platform/billing/overview', headers })
  assert.equal(teamManager.statusCode, 200)
  assert.deepEqual(teamManager.json(), { tenant: { organizationId: id, teamId: id }, roles: ['member'] })
  selected = false
  const orgManager = await app.inject({ url: '/api/v1/billing-platform/billing/overview', headers })
  assert.equal(orgManager.statusCode, 200)
  assert.deepEqual(orgManager.json(), { tenant: { organizationId: id }, roles: ['admin'] })
  const content = await app.inject({ url: '/api/content-probe', headers })
  assert.equal(content.statusCode, 403)
  assert.equal(content.json().error.code, 'UOA_SELECTED_TEAM_REQUIRED')
})

test('unknown roles and wrong organisation responses never recover local owner powers', async () => {
  for (const [org, expected] of [
    [{ org_id: 'org_acme', org_role: 'unknown' }, { status: 'forbidden' }],
    [{ org_id: 'org_other', org_role: 'owner' }, {
      status: 'forbidden', authorityFailure: { kind: 'http', statusCode: 403 },
    }],
  ] as const) {
    let calls = 0
    const deps = requestDeps(async () => { calls += 1; return json({ org }) })
    assert.deepEqual(await authorizeUoaRequest('org_acme', identity, deps), expected)
    assert.equal(calls, 1, 'unknown roles and wrong-organisation denials never retry')
  }
})
