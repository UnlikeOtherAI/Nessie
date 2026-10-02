import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import Fastify from 'fastify'

import { sendApiError } from '../src/lib/api.js'
import { createRequestHelpers } from '../src/lib/request-helpers.js'
import { registerTriggerRoutes } from '../src/routes/triggers.js'
import type { RouteDeps } from '../src/routes/types.js'
import { seedStandingPolicyRoutes as seed } from './standing-policy-routes-fixture.js'

/** Workflow edits retain trigger read authority and use Computers' existing
 * grants without preparing another machine policy or accepting retired gates. */

const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip

runDatabaseTest('workflow edits need no machine setup, and trigger reads retain their authority', async (t) => {
  const prisma = new PrismaClient()
  const suffix = randomUUID()
  const s = await seed(prisma, suffix)
  const owner = await prisma.user.create({ data: { displayName: 'Owner', email: `owner-${suffix}@example.test` } })
  await prisma.organizationMember.create({ data: { organizationId: s.organizationId, role: 'owner', userId: owner.id } })
  t.after(async () => {
    await prisma.executorContinuation.deleteMany({ where: { executorId: { in: [s.minis, s.bare] } } })
    await prisma.executorPrivateAssignment.deleteMany({ where: { executorId: { in: [s.minis, s.bare] } } })
    await prisma.executorAgentOperationGrant.deleteMany({ where: { executorId: { in: [s.minis, s.bare] } } })
    await prisma.executorStandingPolicy.deleteMany({ where: { organizationId: s.organizationId } })
    await prisma.executor.deleteMany({ where: { id: { in: [s.minis, s.bare] } } })
    await prisma.organization.deleteMany({ where: { id: s.organizationId } })
    await prisma.user.deleteMany({ where: { id: { in: [s.authorId, s.colleagueId, owner.id] } } })
    await prisma.$disconnect()
  })

  let actorId = s.authorId
  let roles = ['member']
  const as = (userId: string, asRoles: string[] = ['member']) => {
    actorId = userId
    roles = asRoles
  }
  const helpers = createRequestHelpers(prisma)
  const deps = {
    buildChannelRealtimeScopes: helpers.buildChannelRealtimeScopes,
    config: { api: { rateLimit: {} } },
    encryptionKeyRing: `trigger-edit-${suffix}`,
    isAgentAccessibleToActor: helpers.isAgentAccessibleToActor,
    isTriggerAccessibleToActor: helpers.isTriggerAccessibleToActor,
    resolveAgentTriggerHolder: helpers.resolveAgentTriggerHolder,
    prisma,
    rateLimiter: { guard: async () => ({ allowed: true }) },
    realtimeHub: { publishWs: async (_scopes: unknown[], input: Record<string, unknown>) => ({ ...input, type: 'event' }) },
    requireActorContext: () => AuthorizedActionContextSchema.parse({
      actionContext: { requestId: randomUUID() },
      actor: { actorId, actorType: 'user', roles },
      tenant: { organizationId: s.organizationId, teamId: s.teamId },
    }),
    // What the server's own gate does: owners pass, everyone else is refused.
    requireOrgAdmin: (context: { actor: { roles?: string[] } }, reply: Parameters<typeof sendApiError>[0]) => {
      if ((context.actor.roles ?? []).some((role) => role === 'owner' || role === 'admin')) return true
      sendApiError(reply, 403, 'FORBIDDEN', 'Owner or admin access required')
      return false
    },
    requireUserActor: () => true,
  } as unknown as RouteDeps
  const app = Fastify()
  registerTriggerRoutes(app, deps)
  t.after(() => app.close())
  const trigger = `/api/triggers/${s.triggerId}`

  // The author can read the workflow; another member cannot.
  type Record = { data: { config: { [key: string]: unknown }; id: string; type: string } }
  const read = async (url: string) => {
    const response = await app.inject({ method: 'GET', url })
    return { body: JSON.parse(response.body) as unknown, status: response.statusCode }
  }
  const byAuthor = await read(trigger)
  assert.equal(byAuthor.status, 200, JSON.stringify(byAuthor.body))
  const record = (byAuthor.body as Record).data
  assert.deepEqual([record.id, record.type], [s.triggerId, 'ticket_changed'])
  assert.equal(record.config.authorUserId, undefined, 'who set it up stays on the server')
  const history = await read(`${trigger}/history?limit=5`)
  assert.equal(history.status, 200, JSON.stringify(history.body))
  assert.ok(Array.isArray((history.body as { data: unknown }).data))
  // An author who can no longer edit the board has lost the page with it.
  await prisma.projectMember.deleteMany({ where: { projectId: s.projectId, userId: s.authorId } })
  assert.equal((await read(trigger)).status, 404, 'an author off the project is not told it exists')
  assert.equal((await read(`${trigger}/history`)).status, 404)
  await prisma.projectMember.create({ data: { projectId: s.projectId, role: 'member', userId: s.authorId } })
  assert.equal((await read(trigger)).status, 200)
  as(s.colleagueId)
  assert.equal((await read(trigger)).status, 404, 'a member who did not set it up is not told it exists')
  assert.equal((await read(`${trigger}/history`)).status, 404)
  assert.equal((await read('/api/triggers/not-a-trigger')).status, 404)
  as(owner.id, ['owner'])
  assert.equal((await read(trigger)).status, 200, 'an owner reads it as every Triggers read')
  assert.equal((await read(`${trigger}/history`)).status, 200)

  // Saving one written workflow never asks for ticket-specific machine access.
  type Saved = { data: { id: string; machineAccess?: unknown; name?: string; config: { instructions: { general: string }; onAssignment: boolean } } }
  const save = async (payload: object) => {
    const response = await app.inject({ method: 'PUT', payload, url: trigger })
    assert.equal(response.statusCode, 200, response.body)
    return (JSON.parse(response.body) as Saved).data
  }
  const renamed = await save({ name: 'Pick up tickets now' })
  assert.deepEqual([renamed.name, renamed.machineAccess], ['Pick up tickets now', undefined])
  const instructions = 'Read the ticket, use an available computer, and open a pull request.'
  const edited = await save({ config: { instructions: { general: instructions }, onAssignment: true } })
  assert.equal(edited.id, s.triggerId)
  assert.equal(edited.config.instructions.general, instructions)
  assert.equal(edited.config.onAssignment, true)
  assert.equal(edited.machineAccess, undefined)
  assert.equal(await prisma.executorStandingPolicy.count({ where: { organizationId: s.organizationId } }), 0)
  const retired = await app.inject({ method: 'PUT', payload: { config: { limits: { wakesPerTicket: 5 } } }, url: trigger })
  assert.equal(retired.statusCode, 400, retired.body)
})
