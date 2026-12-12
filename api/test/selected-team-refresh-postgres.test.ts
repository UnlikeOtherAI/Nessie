import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import Fastify from 'fastify'
import cookie from '@fastify/cookie'
import { PrismaClient } from '@prisma/client'
import { loadConfig } from '@nessie/config'
import { completeConsumedAuthSession } from '../src/routes/auth-session-completion.js'
import { registerApiErrorHandler } from '../src/lib/error-handler.js'
import { createSessionIssuers } from '../src/services/session-issuers.js'
import { consumeRefreshToken, hashRefreshToken, issueRefreshToken } from '../src/services/refresh-token.js'
import type { UoaRequestAuthorization } from '../src/services/uoa-request-authorization.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip
const secret = 'selected-context-rotation-fixture'

for (const outcome of ['unavailable', 'refused'] as const) {
  dbTest(`a committed rotation retains its successor cookie when live source admission is ${outcome}`, async t => {
    const prisma = new PrismaClient()
    const subject = randomUUID()
    const organization = await prisma.organization.create({ data: { externalOrgId: randomUUID(), name: null } })
    const user = await prisma.user.create({ data: { uoaSub: subject, email: null, displayName: null } })
    t.after(async () => {
      await prisma.organization.delete({ where: { id: organization.id } })
      await prisma.user.delete({ where: { id: user.id } })
      await prisma.$disconnect()
    })
    const identity = { organizationId: organization.externalOrgId!, teamId: randomUUID(), subject, tokenVersion: 1 }
    const project = await prisma.project.create({ data: { organizationId: organization.id, name: 'Refresh product' } })
    await prisma.team.create({ data: { projectId: project.id, externalOrgId: identity.organizationId,
      externalTeamId: identity.teamId } })
    const sid = randomUUID()
    await prisma.authSession.create({ data: { id: sid, userId: user.id } })
    const issued = await issueRefreshToken(prisma, {
      userId: user.id, organizationId: organization.id, sessionId: sid, providerId: 'uoa', providerType: 'uoa',
      ttlSeconds: 3600, encryption: secret, uoaSession: {
        configUrl: 'https://example.test/config', identity, refreshToken: `upstream-${subject}`,
        refreshTokenExpiresAt: new Date(Date.now() + 86_400_000),
      },
    })
    const consumed = await consumeRefreshToken(prisma, {
      authSecret: secret, encryption: secret, rawToken: issued.rawToken, ttlSeconds: 3600,
      advanceUoaSessionBinding: async () => {},
      refreshUoaSession: async () => ({ identity, accessToken: 'fixture-access',
        refreshToken: `successor-${subject}`, refreshTokenExpiresAt: new Date(Date.now() + 86_400_000) }),
    })
    assert.ok(consumed.ok)
    assert.notEqual(consumed.rawToken, issued.rawToken)
    const authorize = async (): Promise<UoaRequestAuthorization> => ({
      status: outcome === 'unavailable' ? 'unavailable' : 'forbidden',
    })
    const config = loadConfig({ argv: [], env: { NESSIE_MODE: 'local' } })
    const issuers = createSessionIssuers({ authSecret: secret, defaultProviderType: 'local-bootstrap',
      prisma, tokenTtlSeconds: 3600, authorizeUoaRequest: authorize })
    const app = Fastify()
    t.after(() => app.close())
    await app.register(cookie)
    registerApiErrorHandler(app)
    app.post('/api/auth/refresh', async (_request, reply) => completeConsumedAuthSession(
      { prisma, config, ...issuers, uoaAssuranceResolver: undefined }, reply,
      { consumed, presentedRawToken: issued.rawToken, authorizeUoaRequest: authorize },
    ))
    const response = await app.inject({ method: 'POST', url: '/api/auth/refresh' })
    assert.equal(response.statusCode, outcome === 'unavailable' ? 503 : 403, response.body)
    assert.equal(response.json().error.code, outcome === 'unavailable' ? 'UOA_UNAVAILABLE' : 'SSO_TEAM_REAUTH_REQUIRED')
    assert.equal(response.json().data, undefined)
    assert.ok(String(response.headers['set-cookie']).includes(consumed.rawToken))
    const live = await prisma.refreshToken.findUniqueOrThrow({
      where: { tokenHash: hashRefreshToken(consumed.rawToken) } })
    assert.equal(live.revokedAt, null)
    const credential = await prisma.uoaSessionCredential.findUniqueOrThrow({ where: { familyId: consumed.familyId } })
    assert.equal(credential.refreshTokenHash, hashRefreshToken(`successor-${subject}`))
  })
}
