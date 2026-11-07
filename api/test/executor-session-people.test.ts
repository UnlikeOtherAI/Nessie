import assert from 'node:assert/strict'
import test from 'node:test'
import Fastify from 'fastify'
import type { PrismaClient } from '@prisma/client'
import { prepareActorHumanAuthority, type HumanAuthorityAdmission, type HumanAuthorityReceipt } from '@nessie/runtime'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import { prepareExecutorSessionRecipient, readExecutorSessionShares } from '../src/routes/executor-session-people.js'
import { registerExecutorSessionViewRoutes } from '../src/routes/executor-session-views.js'
import type { RouteDeps } from '../src/routes/types.js'

const id = '00000000-0000-4000-8000-000000000001'
const recipientId = '00000000-0000-4000-8000-000000000002'
const input = { executorId: id, sessionId: id }

const fixture = async () => {
  let ownsSession = true
  let displayReads = 0
  let rosterReads = 0
  const source = AuthorizedActionContextSchema.parse({ actor: { actorType: 'user', actorId: id },
    tenant: { organizationId: id, teamId: id }, actionContext: { requestId: 'session-people-test',
      uoaIdentity: { subject: id, organizationId: 'org', teamId: 'team', tokenVersion: 1 } } })
  const allowed = { status: 'allowed' as const, recheckBy: new Date(Date.now() + 30_000), entitlements: {
    kind: 'uoa' as const, organizationId: id, userId: id, organizationRole: 'member',
    teamIds: [id], teamRoles: { team: 'member' },
  } }
  const receipt = Object.freeze({}) as HumanAuthorityReceipt
  const admission = Object.assign(async () => allowed, { prepare: async () => ({ decision: allowed, receipt }),
    consume: async () => allowed }) as HumanAuthorityAdmission
  const actor = (await prepareActorHumanAuthority(admission, source)).actorContext!
  const prisma = {
    organization: { findUnique: async () => ({ externalOrgId: 'org' }) },
    organizationMember: { findFirst: () => { throw new Error('bound membership mirror read') } },
    team: { findFirst: async () => ({ externalTeamId: 'team' }) },
    user: {
      upsert: async () => ({ id: recipientId, uoaSub: 'recipient' }),
      findMany: async (query: { select: Record<string, unknown> }) => {
        assert.equal('displayName' in query.select || 'email' in query.select, false, 'no durable bound profiles')
        return [{ id: recipientId, uoaSub: 'recipient', createdAt: new Date(), updatedAt: new Date(),
          statuses: [], channelMembers: [] }]
      },
    },
    executorHostSession: { findFirst: async () => ownsSession ? { ownerKey: 'managed', executor: { pairingOwnerUserId: id } } : null },
    executorHostSessionShare: { findMany: async (query: { select?: { grantedByUserId?: boolean } }) => {
      if (query.select?.grantedByUserId) return []
      assert.deepEqual(query.select, { userId: true })
      return [{ userId: recipientId }]
    } },
  } as unknown as PrismaClient
  const deps = { prisma,
    uoaIdentityDirectory: { listCurrent: async (request: { externalTeamId: string }) => {
      rosterReads++
      assert.equal(request.externalTeamId, 'team')
      return [{ uoaSub: 'recipient', orgRole: 'member', status: 'ACTIVE',
        email: 'fresh@example.test', displayName: 'Fresh directory name' }]
    } },
    personDisplays: { resolve: async (_db: unknown, request: { userIds: string[] }) => {
      displayReads++
      assert.deepEqual(request.userIds, [recipientId])
      return [{ userId: recipientId, displayName: 'UOA display name', email: 'live@example.test' }]
    } },
  } as unknown as RouteDeps
  return { actor, deps, deny: () => { ownsSession = false }, reads: () => ({ displayReads, rosterReads }) }
}

test('share names and email resolve from the live UOA display adapter after session admission', async () => {
  const f = await fixture()
  assert.deepEqual(await readExecutorSessionShares(f.deps, f.actor, input), [
    { userId: recipientId, displayName: 'UOA display name', email: 'live@example.test' },
  ])
  f.deny()
  await assert.rejects(readExecutorSessionShares(f.deps, f.actor, input), /Session not found/u)
  assert.equal(f.reads().displayReads, 1, 'denied sessions cannot reach display hydration')
})

test('the existing email doorway selects only the exact current team roster, with no local mirror lookup', async () => {
  const f = await fixture()
  const fresh = await prepareExecutorSessionRecipient(f.deps, f.actor, input, 'FRESH@example.test')
  assert.deepEqual(fresh.change, { userId: recipientId })
  assert.ok(fresh.prepared)
  const stale = await prepareExecutorSessionRecipient(f.deps, f.actor, input, 'old-mirror@example.test')
  assert.deepEqual(stale.change, { userId: '' })
  f.deny()
  await assert.rejects(prepareExecutorSessionRecipient(f.deps, f.actor, input, 'fresh@example.test'), /Session not found/u)
  assert.equal(f.reads().rosterReads, 2)
})

test('the existing HTTP Shares doorway returns live profiles after admission and hides a denied session', async t => {
  const f = await fixture()
  const app = Fastify()
  t.after(() => app.close())
  registerExecutorSessionViewRoutes(app, { ...f.deps, requireActorContext: () => f.actor,
    requireUserActor: () => true } as unknown as RouteDeps)
  const url = `/api/executors/${id}/coding-sessions/${id}/shares`
  const result = await app.inject({ method: 'GET', url })
  assert.equal(result.statusCode, 200)
  assert.deepEqual(result.json().data, [
    { userId: recipientId, displayName: 'UOA display name', email: 'live@example.test' },
  ])
  assert.equal(result.headers['cache-control'], 'no-store')
  f.deny()
  assert.equal((await app.inject({ method: 'GET', url })).statusCode, 404)
  assert.equal(f.reads().displayReads, 1)
})
