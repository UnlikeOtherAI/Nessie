import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import Fastify from 'fastify'
import cookie from '@fastify/cookie'
import { PrismaClient } from '@prisma/client'
import { loadConfig } from '@nessie/config'
import { createTeamEnvironmentInTransaction, type UoaRosterDeps } from '@nessie/team-admin'
import { completeConsumedAuthSession } from '../src/routes/auth-session-completion.js'
import { registerApiErrorHandler } from '../src/lib/error-handler.js'
import { createSessionIssuers } from '../src/services/session-issuers.js'
import { consumeRefreshToken, hashRefreshToken, issueRefreshToken } from '../src/services/refresh-token.js'
import { rememberUoaTeamDirectory } from '../src/services/uoa-directory-cache.js'
import type { UoaRequestAuthorization } from '../src/services/uoa-request-authorization.js'
import { admitsUoaSelectedTeam } from '../src/services/uoa-selected-team-admission.js'
import { withUoaRosterEnvironment } from './support/uoa-session-context-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip
const secret = 'selected-context-rotation-fixture'

for (const outcome of ['allowed', 'unavailable', 'refused'] as const) {
  dbTest(`a persisted UOA rotation with refused remembered B and ${outcome} source A`, async (t) =>
    withUoaRosterEnvironment(async () => {
    const prisma = new PrismaClient()
    t.after(() => prisma.$disconnect())
    const suffix = randomUUID()
    const externalOrgId = `org-${suffix}`
    const organization = await prisma.organization.create({ data: { externalOrgId, name: null } })
    const user = await prisma.user.create({ data: { uoaSub: suffix } })
    await prisma.organizationPrincipal.create({ data: {
      organizationId: organization.id, userId: user.id, uoaSub: suffix,
    } })
    const a = await prisma.$transaction((tx) => createTeamEnvironmentInTransaction(tx, {
      organizationId: organization.id, externalOrgId, externalTeamId: `a-${suffix}`, name: null,
    }))
    const b = await prisma.$transaction((tx) => createTeamEnvironmentInTransaction(tx, {
      organizationId: organization.id, externalOrgId, externalTeamId: `b-${suffix}`,
      name: null,
    }))
    const identity = { organizationId: externalOrgId, teamId: `a-${suffix}`, subject: suffix, tokenVersion: 1 }
    const scope = { organizationId: organization.id, externalOrganizationId: externalOrgId, teamId: b.teamId }
    const actualMember = { status: 'allowed' as const, role: 'member', externalTeamIds: [`b-${suffix}`] }
    assert.equal(await admitsUoaSelectedTeam(prisma, scope, actualMember), true, 'actual member/creator remains admitted')
    assert.equal(await admitsUoaSelectedTeam(prisma, { ...scope, externalOrganizationId: 'another-org' }, actualMember), false)
    assert.equal(await admitsUoaSelectedTeam(prisma, { ...scope, organizationId: randomUUID() }, actualMember), false)
    await assert.rejects(
      prisma.team.update({ where: { id: b.teamId }, data: { systemManaged: true } }),
      /UOA team identity and anchor are immutable/i,
      'a materialized UOA team cannot become a hidden system team',
    )
    await assert.rejects(
      prisma.team.update({ where: { id: b.teamId }, data: { externalTeamId: null } }),
      /UOA team identity and anchor are immutable/i,
      'a materialized UOA team cannot lose its stable reference',
    )
    assert.equal(await admitsUoaSelectedTeam(prisma, scope, actualMember), true,
      'rejected local edits leave the exact provider binding intact')
    await prisma.integratedProduct.upsert({ where: { slug: 'nessie' }, update: {}, create: {
      slug: 'nessie', name: 'Nessie', summary: 'Product', category: 'project_management',
      authMode: 'uoa_sso', defaultInstallState: 'native',
    } })
    await prisma.productAccountLink.create({ data: {
      organizationId: organization.id, userId: user.id, productSlug: 'nessie', status: 'linked',
      uoaSub: suffix, uoaTokenVersion: 1,
    } })
    const sid = randomUUID()
    await prisma.authSession.create({
      data: { id: sid, userId: user.id, organizationWideTeamId: b.teamId },
    })
    const issued = await issueRefreshToken(prisma, {
      userId: user.id, organizationId: organization.id, sessionId: sid, providerId: 'uoa', providerType: 'uoa',
      ttlSeconds: 3600, encryption: secret, uoaSession: {
        configUrl: 'https://example.test/config', identity, refreshToken: `upstream-${suffix}`,
        refreshTokenExpiresAt: new Date(Date.now() + 86_400_000),
      },
    })
    const consumed = await consumeRefreshToken(prisma, {
      authSecret: secret, encryption: secret, rawToken: issued.rawToken, ttlSeconds: 3600,
      advanceUoaSessionBinding: async () => {},
      refreshUoaSession: async () => ({ identity, accessToken: 'fixture-access',
        refreshToken: `successor-${suffix}`, refreshTokenExpiresAt: new Date(Date.now() + 86_400_000) }),
    })
    assert.ok(consumed.ok)
    assert.notEqual(consumed.rawToken, issued.rawToken, 'the actual rotation committed a successor')
    let proofCalls = 0
    const authorize = async (): Promise<UoaRequestAuthorization> => {
      proofCalls += 1
      // First proof definitively removes B, independently of the later source-A verdict.
      if (proofCalls === 1 || outcome === 'allowed') {
        return { status: 'allowed', role: 'member', externalTeamIds: [identity.teamId] }
      }
      return { status: outcome === 'unavailable' ? 'unavailable' : 'forbidden' }
    }
    rememberUoaTeamDirectory(user.id, {
      entries: [{ organizationId: externalOrgId, teamId: identity.teamId, label: 'Source A' }],
      pendingInvites: undefined,
    })
    const config = loadConfig({ argv: [], env: { NESSIE_MODE: 'local' } })
    let rosterRequestCount = 0
    const rosterDeps: UoaRosterDeps = {
      fetchImpl: async () => {
        rosterRequestCount += 1
        return Response.json({ data: [{ subject: suffix, status: 'ACTIVE',
          orgRole: 'member', teamRole: 'member', identity: { displayName: 'Current member' } }],
        meta: { hasMore: false } })
      },
      resolveHost: async () => ['8.8.8.8'],
      uoaConfigured: true,
    }
    const issuers = createSessionIssuers({ authSecret: secret, defaultProviderType: 'local-bootstrap',
      prisma, tokenTtlSeconds: 3600, authorizeUoaRequest: authorize })
    const app = Fastify()
    t.after(() => app.close())
    await app.register(cookie)
    registerApiErrorHandler(app)
    app.post('/api/auth/refresh', async (_request, reply) => completeConsumedAuthSession(
      { prisma, config, ...issuers }, reply, { consumed, presentedRawToken: issued.rawToken,
        authorizeUoaRequest: authorize, uoaRosterDeps: rosterDeps },
    ))
    const response = await app.inject({ method: 'POST', url: '/api/auth/refresh' })
    assert.equal(response.statusCode,
      outcome === 'allowed' ? 200 : outcome === 'unavailable' ? 503 : 401,
      `${response.body}; injected live-roster requests=${rosterRequestCount}`)
    assert.ok(rosterRequestCount > 0, 'refresh resolves the exact live team roster before issuing Me')
    const remembered = await prisma.authSession.findUniqueOrThrow({ where: { id: sid } })
    assert.equal(remembered.organizationWideTeamId, null, 'only the refused B selection is forgotten')
    const live = await prisma.refreshToken.findUniqueOrThrow({
      where: { tokenHash: hashRefreshToken(consumed.rawToken) },
    })
    if (outcome === 'allowed') {
      assert.equal(response.json().data.me.context.teamId, a.teamId)
      assert.equal(response.json().data.me.context.projectId, a.projectId)
    } else {
      assert.equal(response.json().error.code,
        outcome === 'unavailable' ? 'UOA_AUTHORIZATION_UNAVAILABLE' : 'REFRESH_REAUTH_REQUIRED')
      assert.equal(response.json().data, undefined, 'no partial B or A Me payload on failure')
    }
    if (outcome !== 'refused') {
      assert.equal(live.revokedAt, null)
      assert.ok(String(response.headers['set-cookie']).includes(consumed.rawToken), 'new cookie survives post-rotation proof')
      const credential = await prisma.uoaSessionCredential.findUniqueOrThrow({ where: { familyId: consumed.familyId } })
      assert.equal(credential.refreshTokenHash, hashRefreshToken(`successor-${suffix}`))
    } else assert.ok(live.revokedAt, 'definitive source refusal retains the existing family retirement policy')
  }))
}
