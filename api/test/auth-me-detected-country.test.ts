import assert from 'node:assert/strict'
import test from 'node:test'

import Fastify from 'fastify'
import type { PrismaClient } from '@prisma/client'

import { registerAuthRoutes } from '../src/routes/auth.js'
import { visitorCountry } from '../src/services/visitor-country.js'

const userId = '00000000-0000-4000-8000-00000000000a'
const organizationId = '00000000-0000-4000-8000-000000000001'
const projectId = '00000000-0000-4000-8000-000000000002'
const teamId = '00000000-0000-4000-8000-000000000003'

const claims = { sub: userId, org: organizationId, proj: projectId, team: teamId, roles: ['owner'],
  providerId: 'local', providerType: 'local-bootstrap', sid: 'session-1', iat: 1_700_000_000, exp: 1_700_086_400 }
const user = { id: userId, email: 'owner@example.com', displayName: 'Owner', avatarUrl: null,
  avatarAttachmentId: null, pronouns: null, superAdmin: false, preferences: null }

/** The real GET /api/auth/me handler behind one trusted proxy hop, as production runs behind Caddy. */
const makeApp = () => {
  const app = Fastify({ logger: false, trustProxy: 'loopback' })
  registerAuthRoutes(app, {
    prisma: {
      organizationMember: { findMany: async () => [] },
      projectMember: { findMany: async () => [] },
      teamMember: { findMany: async () => [] },
      guestSetup: { count: async () => 0 },
      teamSectionRule: { findMany: async () => [] },
    scopedSetting: { findMany: async () => [] },
    } as unknown as PrismaClient,
    config: { mode: 'hosted', auth: { autoRedirectToSso: false }, automaticMembership: { enabled: false },
      teamData: { enabled: false } },
    getAuthorizationToken: () => 'token',
    authenticateRequest: async () => ({ authority: 'selected-team', user, claims,
      actorContext: { actor: { actorId: userId, actorType: 'user', roles: ['owner'] },
        tenant: { organizationId, teamId }, actionContext: { requestId: 'detected-country' } } }),
  } as unknown as Parameters<typeof registerAuthRoutes>[1])
  return app
}

// Public DNS/registry addresses exercise the bundled database without network requests.
test('the visitor country comes from the bundled address database', async () => {
  assert.equal(await visitorCountry('217.31.205.50'), 'CZ')
  assert.equal(await visitorCountry('81.2.69.142'), 'GB')
  assert.equal(await visitorCountry('8.8.8.8'), 'US')
  for (const ip of ['127.0.0.1', '::1', '192.0.2.1']) assert.equal(await visitorCountry(ip), null, ip)
})

test('/api/auth/me names the country of the trusted client address, and nothing a caller says', async () => {
  const app = makeApp()
  try {
    const czech = await app.inject({ url: '/api/auth/me', headers: { 'x-forwarded-for': '217.31.205.50' } })
    assert.equal(czech.statusCode, 200)
    assert.equal(czech.json().data.detectedCountry, 'CZ')
    assert.equal(czech.json().data.user.id, userId)
    // A country header, and an address the one trusted hop did not add, change nothing.
    const spoofed = await app.inject({ url: '/api/auth/me?country=CZ',
      headers: { 'x-forwarded-for': '217.31.205.50, 8.8.8.8', 'cf-ipcountry': 'GB' } })
    assert.equal(spoofed.json().data.detectedCountry, 'US')
    const local = await app.inject({ url: '/api/auth/me' })
    assert.equal(local.json().data.detectedCountry, null)
  } finally { await app.close() }
})
