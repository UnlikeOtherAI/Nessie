import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import Fastify from 'fastify'
import { PrismaClient } from '@prisma/client'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import { registerTaskChecklistRoutes } from '../src/routes/task-checklists.js'
import type { RouteDeps } from '../src/routes/types.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip
dbTest('a human edits Checklist through REST without an agent and cross-team routes reveal nothing', async () => {
  const prisma = new PrismaClient()
  const app = Fastify()
  const organizationId = randomUUID()
  const userId = randomUUID()
  try {
    await prisma.organization.create({ data: { id: organizationId, name: 'REST checklist' } })
    const project = await prisma.project.create({ data: { organizationId, name: 'Checklist project' } })
    const team = await prisma.team.create({ data: { projectId: project.id, name: 'Checklist team' } })
    await prisma.project.update({ where: { id: project.id }, data: { teamId: team.id } })
    await prisma.user.create({ data: { id: userId, displayName: 'Test person', email: `${userId}@example.test` } })
    await prisma.organizationMember.create({ data: { organizationId, userId, role: 'owner' } })
    const task = await prisma.task.create({ data: { organizationId, projectId: project.id, title: 'Ship' } })
    let selectedTeam = team.id
    const actor = () => AuthorizedActionContextSchema.parse({
      actor: { actorType: 'user', actorId: userId, roles: ['owner'] },
      tenant: { organizationId, teamId: selectedTeam }, actionContext: { requestId: randomUUID() },
    })
    app.addHook('onRequest', async (request) => { request.authenticatedWith = 'session' })
    registerTaskChecklistRoutes(app, {
      prisma, requireActorContext: actor, requireUserActor: () => true,
      taskVisibilityFor: async () => ({
        accessibleProjectIds: [project.id], actorUserId: userId, teamId: selectedTeam,
      }),
      realtimeHub: { publishWs: async () => undefined },
    } as unknown as RouteDeps)
    const url = `/api/v1/tasks/${task.id}/checklist`
    const created = await app.inject({ method: 'POST', url, payload: { title: 'Shipping', steps: [{ title: 'Verify' }] } })
    assert.equal(created.statusCode, 201, created.body)
    const key = created.json().data.steps[0].key as string
    const updated = await app.inject({ method: 'PATCH', url,
      payload: { action: 'update', stepKey: key, completed: true, result: 'Ready' } })
    assert.equal(updated.statusCode, 200, updated.body)
    assert.equal((await app.inject({ method: 'GET', url })).json().data.steps[0].result, 'Ready')
    const event = await prisma.taskEvent.findFirstOrThrow({ where: { taskId: task.id } })
    assert.deepEqual((event.payload as { origin: unknown }).origin, { kind: 'session' })
    assert.equal(await prisma.agent.count({ where: { organizationId } }), 0)
    selectedTeam = randomUUID()
    assert.equal((await app.inject({ method: 'GET', url })).statusCode, 404)
    assert.equal((await app.inject({ method: 'PATCH', url, payload: { action: 'delete' } })).statusCode, 404)
    assert.ok(await prisma.taskChecklist.findUnique({ where: { taskId: task.id } }))
  } finally {
    await app.close()
    await prisma.organization.deleteMany({ where: { id: organizationId } })
    await prisma.user.deleteMany({ where: { id: userId } })
    await prisma.$disconnect()
  }
})
