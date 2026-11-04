import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import cookie from '@fastify/cookie'
import Fastify from 'fastify'
import { PrismaClient } from '@prisma/client'
import { loadConfig } from '@nessie/config'

import { registerApiErrorHandler } from '../src/lib/error-handler.js'
import { registerAuthRefreshRoute } from '../src/routes/auth-refresh.js'
import { completeConsumedAuthSession } from '../src/routes/auth-session-completion.js'
import { createSessionIssuers } from '../src/services/session-issuers.js'
import { consumeRefreshToken, issueRefreshToken } from '../src/services/refresh-token.js'
import { issueTenantSessionHandoff } from '../src/services/tenant-session-handoff.js'
import type { RouteDeps } from '../src/routes/types.js'

/**
 * Redeeming a handoff answers the team its issuer verified (`tenantTeam`), so
 * the tenant does not ask `/api/hosts/team` again; a completion asked for a
 * `tenantHandoff` binds its proof to exactly the family it just rotated.
 */

const dbTest = process.env.DATABASE_URL ? test : test.skip
const SECRET = 'tenant-handoff-redemption-secret'
const TARGET = 'https://acme.nessie.test'
const SLOT = '0123456789abcdef'
const TEAM = { externalOrgId: 'uoa-org-acme', externalTeamId: 'uoa-team-design' }

const seedPerson = async (prisma: PrismaClient) => {
  const organization = await prisma.organization.create({ data: { name: `handoff-${randomUUID()}` } })
  const project = await prisma.project.create({ data: { organizationId: organization.id, name: 'Handoff' } })
  const team = await prisma.team.create({ data: { projectId: project.id, name: 'Handoff team' } })
  const user = await prisma.user.create({ data: { email: `${randomUUID()}@handoff.test`, displayName: 'Handoff',
    organizationMembers: { create: { organizationId: organization.id, role: 'owner' } },
    projectMembers: { create: { projectId: project.id } }, teamMembers: { create: { teamId: team.id } } } })
  const issue = async () => {
    const sessionId = randomUUID()
    const familyId = randomUUID()
    const { rawToken } = await issueRefreshToken(prisma, { userId: user.id, organizationId: organization.id,
      sessionId, familyId, providerId: 'local', providerType: 'local-bootstrap', ttlSeconds: 3600 })
    return { familyId, rawToken, sessionId }
  }
  const cleanup = async () => {
    await prisma.user.deleteMany({ where: { id: user.id } })
    await prisma.organization.deleteMany({ where: { id: organization.id } })
  }
  return { cleanup, issue, user }
}

const depsFor = (prisma: PrismaClient) => {
  const config = loadConfig({ argv: [], env: { NESSIE_MODE: 'local' } })
  return {
    prisma, config, authSecret: SECRET, encryptionKeyRing: SECRET,
    allowedCorsOrigins: new Set<string>(), teamHostBaseDomain: 'nessie.test',
    parseHeaderValue: (value: string | undefined) => value,
    rateLimiter: { guard: async () => ({ allowed: true }) },
    ...createSessionIssuers({ authSecret: SECRET, defaultProviderType: 'local-bootstrap', prisma, tokenTtlSeconds: 600 }),
  } as unknown as RouteDeps
}

dbTest('a redeemed handoff answers the team it was verified for, and only for its own sign-in', async (t) => {
  const prisma = new PrismaClient()
  const person = await seedPerson(prisma)
  const app = Fastify({ logger: false })
  t.after(async () => { await app.close(); await person.cleanup(); await prisma.$disconnect() })
  await app.register(cookie)
  registerApiErrorHandler(app)
  registerAuthRefreshRoute(app, depsFor(prisma))
  const a = await person.issue()
  const b = await person.issue()
  const proofFor = (session: typeof a, team?: typeof TEAM) => issueTenantSessionHandoff({ accountSlot: SLOT,
    familyId: session.familyId, sessionId: session.sessionId, tokenVersion: 0, userId: person.user.id,
    targetOrigin: TARGET, ...(team ? { team, teamPath: '/design' } : {}) }, SECRET)
  const redeem = (handoff: string, rawToken: string) => app.inject({ method: 'POST', url: '/api/auth/refresh',
    headers: { origin: TARGET, cookie: `nessie_refresh_${SLOT}=${rawToken}` }, payload: { handoff } })

  const stolen = await redeem(proofFor(a, TEAM), b.rawToken)
  assert.equal(stolen.statusCode, 401, 'session B cannot redeem the proof minted for session A')
  assert.equal(stolen.json().error.code, 'HANDOFF_INVALID')

  const redeemed = await redeem(proofFor(a, TEAM), a.rawToken)
  assert.equal(redeemed.statusCode, 200, redeemed.body)
  assert.deepEqual(redeemed.json().data.tenantTeam, TEAM)
  assert.equal(redeemed.json().data.tenantTeamPath, '/design')
  assert.equal(redeemed.json().data.accountSlot, SLOT)

  const portal = await redeem(proofFor(b), b.rawToken)
  assert.equal(portal.statusCode, 200, portal.body)
  assert.equal(portal.json().data.tenantTeam, undefined, 'a portal proof names no team')
})

dbTest('a completion asked for a handoff binds it to the family and session it rotated', async (t) => {
  const prisma = new PrismaClient()
  const person = await seedPerson(prisma)
  const app = Fastify({ logger: false })
  t.after(async () => { await app.close(); await person.cleanup(); await prisma.$disconnect() })
  await app.register(cookie)
  registerApiErrorHandler(app)
  const source = await person.issue()
  const consumed = await consumeRefreshToken(prisma, { authSecret: SECRET, rawToken: source.rawToken,
    ttlSeconds: 3600 })
  assert.ok(consumed.ok)
  const bindings: unknown[] = []
  app.post('/api/auth/uoa/team', async (_request, reply) => completeConsumedAuthSession(depsFor(prisma), reply, {
    consumed, presentedRawToken: source.rawToken,
    tenantHandoff: async (session) => { bindings.push(session); return { url: `${TARGET}/channels#nessie-handoff=x` } },
  }))
  const response = await app.inject({ method: 'POST', url: '/api/auth/uoa/team',
    headers: { 'x-nessie-account-slot': SLOT } })
  assert.equal(response.statusCode, 200, response.body)
  assert.deepEqual(response.json().data.tenantHandoff, { url: `${TARGET}/channels#nessie-handoff=x` })
  assert.deepEqual(bindings, [{ accountSlot: SLOT, familyId: consumed.familyId, sessionId: source.sessionId,
    tokenVersion: 0, userId: person.user.id }])
})
