import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import Fastify from 'fastify'
import { PrismaClient } from '@prisma/client'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import { registerTaskEvalRoutes } from '../src/routes/task-evals.js'
import type { RouteDeps } from '../src/routes/types.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip
dbTest('a person adds and ticks evals through REST, the change is announced, and another team sees nothing', async () => {
  const prisma = new PrismaClient()
  const app = Fastify()
  const organizationId = randomUUID()
  const userId = randomUUID()
  const published: unknown[] = []
  try {
    await prisma.organization.create({ data: { id: organizationId, name: 'REST evals' } })
    const project = await prisma.project.create({ data: { organizationId, name: 'Eval project' } })
    const team = await prisma.team.create({ data: { projectId: project.id, name: 'Eval team' } })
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
    registerTaskEvalRoutes(app, {
      prisma, requireActorContext: actor, requireUserActor: () => true,
      taskVisibilityFor: async () => ({
        accessibleProjectIds: [project.id], actorUserId: userId, teamId: selectedTeam,
      }),
      realtimeHub: { publishWs: async (message: unknown) => { published.push(message) } },
    } as unknown as RouteDeps)
    const url = `/api/v1/tasks/${task.id}/evals`
    assert.deepEqual((await app.inject({ method: 'GET', url })).json().data,
      { taskId: task.id, evals: [], progress: null })
    const added = await app.inject({ method: 'PATCH', url, payload: {
      action: 'add', title: 'Login works on a phone', description: 'Sign in on iOS and Android.',
      links: [{ label: 'Test plan', url: '/knowledge-base/spaces/a/items/b' }],
    } })
    assert.equal(added.statusCode, 200, added.body)
    const evalId = added.json().data.evals[0].id as string
    const ticked = await app.inject({ method: 'PATCH', url, payload: { action: 'update', evalId, checked: true } })
    assert.equal(ticked.statusCode, 200, ticked.body)
    assert.deepEqual(ticked.json().data.progress, { total: 1, checked: 1 })
    assert.equal((await app.inject({ method: 'GET', url })).json().data.evals[0].checked, true)
    assert.ok(published.length >= 2)
    // A link that is not a page address is refused before anything is written.
    const refused = await app.inject({ method: 'PATCH', url, payload: {
      action: 'update', evalId, links: [{ label: 'x', url: '//evil.example' }],
    } })
    assert.equal(refused.statusCode, 400)
    assert.equal((await app.inject({ method: 'PATCH', url,
      payload: { action: 'remove', evalId: randomUUID() } })).statusCode, 404)
    const event = await prisma.taskEvent.findFirstOrThrow({ where: { taskId: task.id, eventType: 'evals_updated' } })
    assert.deepEqual((event.payload as { origin: unknown }).origin, { kind: 'session' })
    selectedTeam = randomUUID()
    assert.equal((await app.inject({ method: 'GET', url })).statusCode, 404)
    assert.equal((await app.inject({ method: 'PATCH', url, payload: { action: 'remove', evalId } })).statusCode, 404)
    assert.equal(await prisma.taskEval.count({ where: { taskId: task.id } }), 1)
  } finally {
    await app.close()
    await prisma.organization.deleteMany({ where: { id: organizationId } })
    await prisma.user.deleteMany({ where: { id: userId } })
    await prisma.$disconnect()
  }
})
