import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import Fastify from 'fastify'
import { PrismaClient } from '@prisma/client'
import { rateLimitKeyHash } from '@nessie/db'
import { canonicalizeIpIdentity } from '../src/services/rate-limit-identity.js'
import { AuthorizedActionContextSchema, type AuthorizedActionContext } from '@nessie/schemas'
import { registerApiErrorHandler } from '../src/lib/error-handler.js'
import { createRealtimeHub } from '../src/realtime/hub.js'
import {
  registerExecutorPairingCodeRoutes, type ExecutorPairingCodeRouteDeps,
} from '../src/routes/executor-pairing-codes.js'
import { withUoaRosterEnvironment } from './support/uoa-session-context-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('bound pairing HTTP requires the selected current team and retains nullable labels without projections', async () =>
  withUoaRosterEnvironment(async () => {
    const prisma = new PrismaClient()
    const organizationId = randomUUID()
    const userId = randomUUID()
    const subject = `pairing-subject-${randomUUID()}`
    const externalOrgId = `pairing-org-${randomUUID()}`
    const externalA = `pairing-team-a-${randomUUID()}`
    const externalB = `pairing-team-b-${randomUUID()}`
    await prisma.organization.create({ data: { id: organizationId, externalOrgId, name: null } })
    await prisma.user.create({ data: { id: userId, uoaSub: subject } })
    await prisma.organizationPrincipal.create({ data: { organizationId, userId, uoaSub: subject } })
    await prisma.productAccountLink.create({ data: {
      organizationId, userId, productSlug: 'nessie', status: 'linked', uoaSub: subject, uoaTokenVersion: 1,
      activeOrgId: externalOrgId, activeTeamId: externalA,
    } })
    const team = async (externalTeamId: string) => {
      const anchor = await prisma.project.create({ data: { organizationId, name: null } })
      const row = await prisma.team.create({ data: {
        projectId: anchor.id, externalOrgId, externalTeamId, name: null,
      } })
      await prisma.project.update({ where: { id: anchor.id }, data: { teamId: row.id } })
      return row
    }
    const [teamA, teamB] = await Promise.all([team(externalA), team(externalB)])
    let actor = AuthorizedActionContextSchema.parse({
      actor: { actorId: userId, actorType: 'user', roles: ['owner'] },
      tenant: { organizationId, teamId: teamB.id },
      actionContext: { requestId: randomUUID(), uoaIdentity: {
        subject, tokenVersion: 1, organizationId: externalOrgId, teamId: externalA,
      } },
    })
    let allowed = [externalB]
    let upstreamStatus = 200
    let label: string | null = null
    let reads = 0
    let malformed = false
    const sourceAddress = `2001:db8:${randomUUID().slice(0, 4)}:${randomUUID().slice(0, 4)}::1`
    const hub = await createRealtimeHub({
      prisma, databaseUrl: process.env.DATABASE_URL!, poolMax: 2, poolMin: 0,
    })
    const app = Fastify()
    const deps: ExecutorPairingCodeRouteDeps = {
      prisma, realtimeHub: hub, authSecret: 'isolated-pairing-http-test',
      requireActorContext: () => actor,
      requireUserActor: (context): context is AuthorizedActionContext & {
        actor: AuthorizedActionContext['actor'] & { actorType: 'user' }
      } => context.actor.actorType === 'user',
      uoaEntitlementDeps: {
        resolveHost: async () => ['8.8.8.8'],
        fetchImpl: async (url, init) => {
          assert.equal(new URL(String(url)).pathname, '/org/me')
          const assertion = new Headers(init?.headers).get('X-UOA-Subject-Assertion')
          assert.ok(assertion)
          const claims = JSON.parse(Buffer.from(assertion.split('.')[1]!, 'base64url').toString())
          assert.equal(claims.sub, subject)
          reads++
          if (upstreamStatus !== 200) return new Response('', { status: upstreamStatus })
          if (malformed) return Response.json({})
          return Response.json({ org: {
            org_id: externalOrgId, org_role: 'owner', teams: allowed,
            team_directory: [
              { orgId: externalOrgId, teamId: externalA, name: 'Other current team', orgName: 'Current org' },
              { orgId: externalOrgId, teamId: externalB, name: label, orgName: 'Current org' },
            ],
          } })
        },
      },
    }
    registerApiErrorHandler(app)
    registerExecutorPairingCodeRoutes(app, deps)
    const options = () => app.inject('/api/executor-pairing/options')
    try {
      const initial = await options()
      assert.equal(initial.statusCode, 200, initial.body)
      assert.deepEqual(initial.json().data.teams, [{ id: externalB, name: null, projectIds: [teamB.projectId] }])
      assert.deepEqual(initial.json().data.scopes, ['private'])
      label = 'Current selected team'
      assert.equal((await options()).json().data.teams[0].name, label)
      assert.equal((await prisma.team.findUniqueOrThrow({ where: { id: teamB.id } })).name, null)
      assert.equal(await prisma.organizationMember.count({ where: { organizationId } }), 0)
      assert.equal(await prisma.teamMember.count({ where: { teamId: { in: [teamA.id, teamB.id] } } }), 0)
      assert.equal(await prisma.projectMember.count({ where: { project: { organizationId } } }), 0)
      assert.deepEqual(await prisma.user.findUniqueOrThrow({ where: { id: userId },
        select: { email: true, displayName: true, avatarUrl: true } }),
      { email: null, displayName: null, avatarUrl: null })

      allowed = [externalA]
      const refused = await options()
      assert.equal(refused.statusCode, 403, refused.body)
      assert.equal(refused.json().error.code, 'SCOPE_ENTITLEMENT_DENIED')
      const preview = await app.inject({ method: 'POST', url: '/api/executor-pairing/preview',
        payload: { code: '12345678' }, remoteAddress: sourceAddress })
      assert.equal(preview.statusCode, 403, preview.body)
      assert.equal(await prisma.executor.count({ where: { organizationId } }), 0)

      allowed = [externalB]
      upstreamStatus = 503
      const outage = await options()
      assert.equal(outage.statusCode, 503, outage.body)
      assert.equal(outage.json().error.code, 'UOA_ENTITLEMENTS_UNAVAILABLE')
      upstreamStatus = 403
      assert.equal((await options()).statusCode, 403)
      upstreamStatus = 200
      malformed = true
      assert.equal((await options()).statusCode, 503, 'an unusable provider body is not a membership denial')
      malformed = false
      const before = reads
      actor = AuthorizedActionContextSchema.parse({ ...actor, tenant: { organizationId } })
      assert.equal((await options()).statusCode, 403, 'a missing selected team cannot create an unplaced connection')
      assert.equal(reads, before, 'missing selection fails before external I/O')
      actor = AuthorizedActionContextSchema.parse({ ...actor, tenant: { organizationId, teamId: teamB.id } })
      await prisma.productAccountLink.update({ where: { organizationId_userId_productSlug: {
        organizationId, userId, productSlug: 'nessie',
      } }, data: { uoaTokenVersion: 2 } })
      assert.equal((await options()).statusCode, 403)
      assert.equal(reads, before, 'an old credential epoch cannot read a new roster')
    } finally {
      await app.close()
      await hub.close()
      await prisma.rateLimitBucket.deleteMany({ where: { bucket: 'executor.pairing.lookup', keyHash: { in: [
        rateLimitKeyHash('executor.pairing.lookup', `account:${userId}`),
        rateLimitKeyHash('executor.pairing.lookup', `ip:${canonicalizeIpIdentity(sourceAddress)}`),
      ] } } })
      await prisma.organization.delete({ where: { id: organizationId } })
      await prisma.user.delete({ where: { id: userId } })
      await prisma.$disconnect()
    }
  }))
