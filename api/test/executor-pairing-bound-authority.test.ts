import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import Fastify from 'fastify'
import { rateLimitKeyHash } from '@nessie/db'
import { canonicalizeIpIdentity } from '../src/services/rate-limit-identity.js'
import { AuthorizedActionContextSchema, type AuthorizedActionContext } from '@nessie/schemas'
import { registerApiErrorHandler } from '../src/lib/error-handler.js'
import { createRealtimeHub } from '../src/realtime/hub.js'
import {
  registerExecutorPairingCodeRoutes, type ExecutorPairingCodeRouteDeps,
} from '../src/routes/executor-pairing-codes.js'
import { withPairingAuthorityFixture } from './executor-pairing-authority-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('bound pairing HTTP requires the selected current team and retains nullable labels without projections', async () =>
  withPairingAuthorityFixture(async f => {
    const { prisma, organizationId, userId, externalA, externalB, teamA, teamB, state } = f
    let actor = f.actor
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
      uoaEntitlementDeps: f.authority,
    }
    registerApiErrorHandler(app)
    registerExecutorPairingCodeRoutes(app, deps)
    const options = () => app.inject('/api/executor-pairing/options')
    try {
      const initial = await options()
      assert.equal(initial.statusCode, 200, initial.body)
      assert.deepEqual(initial.json().data.teams, [{ id: externalB, name: null, projectIds: [teamB.projectId] }])
      assert.deepEqual(initial.json().data.scopes, ['private'])
      state.label = 'Current selected team'
      assert.equal((await options()).json().data.teams[0].name, state.label)
      assert.equal((await prisma.team.findUniqueOrThrow({ where: { id: teamB.id } })).name, null)
      assert.equal(await prisma.organizationMember.count({ where: { organizationId } }), 0)
      assert.equal(await prisma.teamMember.count({ where: { teamId: { in: [teamA.id, teamB.id] } } }), 0)
      assert.equal(await prisma.projectMember.count({ where: { project: { organizationId } } }), 0)
      assert.deepEqual(await prisma.user.findUniqueOrThrow({ where: { id: userId },
        select: { email: true, displayName: true, avatarUrl: true } }),
      { email: null, displayName: null, avatarUrl: null })

      state.allowed = [externalA]
      const refused = await options()
      assert.equal(refused.statusCode, 403, refused.body)
      assert.equal(refused.json().error.code, 'SCOPE_ENTITLEMENT_DENIED')
      const preview = await app.inject({ method: 'POST', url: '/api/executor-pairing/preview',
        payload: { code: '12345678' }, remoteAddress: sourceAddress })
      assert.equal(preview.statusCode, 403, preview.body)
      assert.equal(await prisma.executor.count({ where: { organizationId } }), 0)

      state.allowed = [externalB]
      state.upstreamStatus = 503
      const outage = await options()
      assert.equal(outage.statusCode, 503, outage.body)
      assert.equal(outage.json().error.code, 'UOA_ENTITLEMENTS_UNAVAILABLE')
      state.upstreamStatus = 403
      assert.equal((await options()).statusCode, 403)
      state.upstreamStatus = 200
      state.malformed = true
      assert.equal((await options()).statusCode, 503, 'an unusable provider body is not a membership denial')
      state.malformed = false
      const before = state.reads
      actor = AuthorizedActionContextSchema.parse({ ...actor, tenant: { organizationId } })
      assert.equal((await options()).statusCode, 403, 'a missing selected team cannot create an unplaced connection')
      assert.equal(state.reads, before, 'missing selection fails before external I/O')
      actor = AuthorizedActionContextSchema.parse({ ...actor, tenant: { organizationId, teamId: teamB.id } })
      await prisma.productAccountLink.update({ where: { organizationId_userId_productSlug: {
        organizationId, userId, productSlug: 'nessie',
      } }, data: { uoaTokenVersion: 2 } })
      assert.equal((await options()).statusCode, 403)
      assert.equal(state.reads, before, 'an old credential epoch cannot read a new roster')
    } finally {
      await app.close()
      await hub.close()
      await prisma.rateLimitBucket.deleteMany({ where: { bucket: 'executor.pairing.lookup', keyHash: { in: [
        rateLimitKeyHash('executor.pairing.lookup', `account:${userId}`),
        rateLimitKeyHash('executor.pairing.lookup', `ip:${canonicalizeIpIdentity(sourceAddress)}`),
      ] } } })
    }
  }))
