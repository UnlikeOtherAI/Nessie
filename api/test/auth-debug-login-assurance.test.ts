import assert from 'node:assert/strict'
import test from 'node:test'
import Fastify from 'fastify'
import type { PrismaClient } from '@prisma/client'
import type { SessionTokenClaims } from '../src/auth/session.js'
import { registerAuthDebugLoginRoutes } from '../src/routes/auth-debug-login.js'
import type { RouteDeps } from '../src/routes/types.js'
import { buildMeResponse } from '../src/services/auth.js'
import { resolveUoaLocalSessionContext } from '../src/services/uoa-session-context.js'
import { prepareUoaRefresh } from '../src/services/refresh-token-uoa.js'
import { loadSessionUserById } from '../src/services/users.js'
import { createUoaAssuranceFixture } from './fixtures/uoa-assurance-fixture.js'
import { settings } from './support/tenant-host-live-fixture.js'

test('debug redemption carries its original proof through team admission and canonical profile hydration', async () => {
  const original = await createUoaAssuranceFixture({ subject: 'debug-person', organizationId: 'debug-org',
    teamId: 'debug-team', tokenVersion: 3 }, settings)
  const app = Fastify()
  const userId = '88888888-8888-4888-8888-888888888888'
  const organizationId = '55555555-5555-4555-8555-555555555555'
  const projectId = '66666666-6666-4666-8666-666666666666'
  const teamId = '99999999-9999-4999-8999-999999999999'
  const link = { userId, id: 'debug-link', status: 'linked', uoaSub: 'debug-person', uoaTokenVersion: 3 }
  const prisma = {
    debugLoginRoute: { findUnique: async () => null },
    productAccountLink: { findFirst: async () => link, findUnique: async () => link },
    team: { findMany: async () => [], findFirst: async () => ({ id: teamId, projectId,
      project: { id: projectId, organizationId } }) },
    guestSetup: { count: async () => 0 },
    teamSectionRule: { findMany: async () => [] },
    scopedSetting: { findMany: async () => [] },
  } as unknown as PrismaClient
  let reads = 0
  let profileSubject = 'debug-person'
  const { settings: fixtureSettings, fetchImpl, resolveHost } = original.depsFor(() => {
    reads += 1
    return { self_identity: { subject: profileSubject, display_name: 'Current person',
      email: 'current@example.test', avatar_image_url: null },
    org: { org_id: 'debug-org', org_role: 'member', teams: ['debug-team'],
      team_roles: { 'debug-team': 'member' },
      team_directory: [{ orgId: 'debug-org', teamId: 'debug-team', name: 'Debug team', orgName: 'Debug org' }] } }
  })
  // Only transport is replaced. The real services must receive custody from the route.
  const transport = { settings: fixtureSettings, fetchImpl, resolveHost }
  const claims = { sub: userId, org: organizationId, proj: projectId, team: teamId, roles: ['member'],
    sid: 'debug-recipient', iat: Math.floor(Date.now() / 1000), exp: Math.floor(Date.now() / 1000) + 1800,
    providerId: 'uoa', providerType: 'uoa', uoaIdentity: original.identity } as SessionTokenClaims
  let cookies = 0
  const deps = { prisma, uoaAssuranceResolver: original.resolver,
    config: { mode: 'local', auth: { autoRedirectToSso: false }, automaticMembership: { enabled: false },
      teamData: { enabled: false },
      api: { rateLimit: { loginIp: { max: 100, windowMs: 60_000 } } } },
    rateLimiter: { guard: async () => ({ allowed: true }) }, allowedCorsOrigins: new Set(),
    buildSessionForUser: async () => ({ token: 'recipient-access', sessionId: claims.sid, claims }),
  } as unknown as RouteDeps
  registerAuthDebugLoginRoutes(app, deps, async () => { cookies += 1 }, {
    issue: async () => { throw new Error('not issuing') }, prepare: prepareUoaRefresh,
    redeem: async () => ({ accessToken: 'upstream-access', refreshToken: 'upstream-refresh',
      configUrl: settings.configUrl, refreshTokenExpiresInSeconds: 1800,
      identity: { externalSubject: 'debug-person', email: 'stale@example.test', uoaTokenVersion: 3,
        assuranceCredentialId: original.identity.assuranceCredentialId,
        team: { activeOrgId: 'debug-org', activeTeamId: 'debug-team', orgRole: 'member',
          teamIds: ['debug-team'], teamRoles: { 'debug-team': 'member' } } } }),
    resolveContext: (db, input, authority) => resolveUoaLocalSessionContext(db, input, { ...transport, ...authority }),
    loadUser: async () => ({ id: userId, preferences: null }) as Awaited<ReturnType<typeof loadSessionUserById>>,
    buildMe: (db, user, session, config, authority) => buildMeResponse(db, user, session, config,
      { ...transport, ...authority }),
  })
  try {
    const response = await app.inject({ method: 'POST', url: '/api/auth/debug-login/redeem',
      payload: { token: 'a'.repeat(43) } })
    assert.equal(response.statusCode, 200, response.body)
    assert.equal(response.json().data.me.user.email, 'current@example.test')
    assert.equal(response.json().data.me.uoaTeams[0].teamId, 'debug-team')
    assert.equal(cookies, 1)
    assert.ok(reads >= 2, 'both admission and profile hydration reach the signed original-proof boundary')
    profileSubject = 'another-person'
    const refused = await app.inject({ method: 'POST', url: '/api/auth/debug-login/redeem',
      payload: { token: 'b'.repeat(43) } })
    assert.equal(refused.statusCode, 401)
    assert.equal(cookies, 1, 'failed canonical profile admission never changes the browser cookie')
  } finally { await app.close(); await original.close() }
})
