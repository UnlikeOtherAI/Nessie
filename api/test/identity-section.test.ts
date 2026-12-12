import assert from 'node:assert/strict'
import test from 'node:test'

import { loadConfig } from '@nessie/config'

import type { ServerContext } from '../src/lib/server-context.js'
import { resolveGlobalRateLimitBucket } from '../src/platform/rate-limit.js'
import { buildIdentityApp } from '../src/sections/identity/index.js'

const actorContext = {
  actionContext: { requestId: 'req-identity-section-test' },
  actor: {
    actorId: '00000000-0000-4000-8000-000000000001',
    actorType: 'user' as const,
    roles: ['owner'],
  },
  tenant: { organizationId: '00000000-0000-4000-8000-000000000002' },
}

const makeFakeServerContext = (prisma: unknown): ServerContext => {
  const config = loadConfig({ argv: [], env: { NESSIE_MODE: 'local' } })
  return {
    MEMBERSHIP_ROLES: ['owner', 'admin', 'member', 'viewer'] as const,
    allowedCorsOrigins: new Set<string>(),
    authSecret: 'test-auth-secret',
    authenticateRequest: async (request) => {
      request.actorContext = actorContext as never
      return true
    },
    buildLocalSession: async () => {
      throw new Error('not used')
    },
    buildSessionForUser: async () => {
      throw new Error('not used')
    },
    config,
    encryptionKeyRing: { activeVersion: 'test', keys: { test: 'test-secret' } },
    getAuthorizationToken: () => null,
    invalidateSessionRevocationCache: () => undefined,
    landingOrigins: new Set<string>(),
    listAccessibleProjectIds: async () => [],
    parseHeaderValue: () => null,
    prisma: prisma as never,
    rateLimiter: {
      guard: async () => ({ allowed: true, remaining: 100, retryAfterSeconds: 0 }),
    } as never,
    requireActorContext: () => actorContext as never,
    requireOrgAdmin: () => true,
    requireOwner: () => true,
    requireUserActor: () => true,
    resolveBootstrapState: async () => null,
    resolveMembershipRole: () => 'member',
    teamHostBaseDomain: undefined,
    tlsCheckKey: undefined,
  } as unknown as ServerContext
}

test('buildIdentityApp boots standalone with canonical /api/v1/identity routes and root routes', async (t) => {
  const prisma = {
    $queryRaw: async () => [{ '?column?': 1 }],
  }
  const serverContext = makeFakeServerContext(prisma)
  const { app } = await buildIdentityApp({
    deps: {
      fileService: {} as never,
      ledgerIdentity: null,
      sharedModelClient: null,
    },
    serverContext,
  })
  t.after(() => app.close())

  const health = await app.inject({ method: 'GET', url: '/api/v1/health' })
  assert.equal(health.statusCode, 200)
  assert.deepEqual(health.json(), { data: { service: 'api-identity', status: 'ok' } })

  const ready = await app.inject({ method: 'GET', url: '/api/v1/health/ready' })
  assert.equal(ready.statusCode, 200)
  assert.equal(ready.json().data.ready, true)
  assert.equal(ready.json().data.service, 'api-identity')

  const providers = await app.inject({ method: 'GET', url: '/api/v1/identity/auth/providers' })
  assert.equal(providers.statusCode, 200)
  assert.ok(Array.isArray(providers.json().data))

  // RFC root route stays at root (returns 404 SSO_NOT_CONFIGURED when UOA env is unset, NOT route NOT_FOUND).
  const jwks = await app.inject({ method: 'GET', url: '/.well-known/jwks.json' })
  assert.equal(jwks.statusCode, 404)
  assert.equal(jwks.json().error.code, 'SSO_NOT_CONFIGURED')

  // Must NOT be mounted under the /api/v1/identity prefix.
  const prefixedJwks = await app.inject({
    method: 'GET',
    url: '/api/v1/identity/.well-known/jwks.json',
  })
  assert.equal(prefixedJwks.statusCode, 404)
  assert.equal(prefixedJwks.json().error.code, 'NOT_FOUND')

  // Greenfield: legacy unversioned paths are gone.
  for (const legacyUrl of [
    '/api/auth/providers',
    '/api/users',
    '/api/team/members',
    '/api/organization/members',
    '/api/hosts/resolve',
  ]) {
    const res = await app.inject({ method: 'GET', url: legacyUrl })
    assert.equal(res.statusCode, 404, legacyUrl)
    assert.equal(res.json().error.code, 'NOT_FOUND', legacyUrl)
  }
})

test('resolveGlobalRateLimitBucket maps canonical identity paths', () => {
  assert.equal(
    resolveGlobalRateLimitBucket({
      isPublic: true,
      method: 'GET',
      routePath: '/api/v1/identity/auth/me',
    }),
    'authMeIp',
  )
  assert.equal(
    resolveGlobalRateLimitBucket({
      isPublic: true,
      method: 'GET',
      routePath: '/api/v1/identity/auth/landing-teams',
    }),
    'landingTeamsIp',
  )
  assert.equal(
    resolveGlobalRateLimitBucket({
      isPublic: false,
      method: 'GET',
      routePath: '/api/v1/identity/hosts/team',
    }),
    'hostsTeamIp',
  )
})
