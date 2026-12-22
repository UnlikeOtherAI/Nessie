import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import Fastify from 'fastify'
import { PrismaClient } from '@prisma/client'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import { registerTaskDependencyRoutes } from '../src/routes/task-dependencies.js'
import type { RouteDeps } from '../src/routes/types.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip
dbTest('a person adds and removes dependencies through REST, and reads why one is refused', async () => {
  const prisma = new PrismaClient()
  const app = Fastify()
  const organizationId = randomUUID()
  const userId = randomUUID()
  const published: unknown[] = []
  try {
    await prisma.organization.create({ data: { id: organizationId, name: 'REST dependencies' } })
    const project = await prisma.project.create({ data: { organizationId, name: 'Home', abbreviation: 'ERP' } })
    const team = await prisma.team.create({ data: { projectId: project.id, name: 'Team' } })
    await prisma.project.update({ where: { id: project.id }, data: { teamId: team.id } })
    const second = await prisma.project.create({ data: { organizationId, teamId: team.id, name: 'Ops', abbreviation: 'OPS' } })
    const elsewhere = await prisma.project.create({ data: { organizationId, name: 'Another team' } })
    const otherTeam = await prisma.team.create({ data: { projectId: elsewhere.id, name: 'Another' } })
    await prisma.project.update({ where: { id: elsewhere.id }, data: { teamId: otherTeam.id } })
    await prisma.user.create({ data: { id: userId, displayName: 'Test person', email: `${userId}@example.test` } })
    await prisma.organizationMember.create({ data: { organizationId, userId, role: 'owner' } })
    const ticket = (title: string, projectId = project.id) =>
      prisma.task.create({ data: { organizationId, projectId, title } })
    const [design, api, release, hidden] = [
      await ticket('Design'), await ticket('API', second.id), await ticket('Release'), await ticket('Hidden', elsewhere.id)]
    let selectedTeam = team.id
    const actor = () => AuthorizedActionContextSchema.parse({
      actor: { actorType: 'user', actorId: userId, roles: ['owner'] },
      tenant: { organizationId, teamId: selectedTeam }, actionContext: { requestId: randomUUID() },
    })
    app.addHook('onRequest', async (request) => { request.authenticatedWith = 'session' })
    registerTaskDependencyRoutes(app, {
      prisma, requireActorContext: actor, requireUserActor: () => true,
      taskVisibilityFor: async () => ({
        accessibleProjectIds: selectedTeam === team.id ? [project.id, second.id] : [],
        actorUserId: userId, teamId: selectedTeam,
      }),
      realtimeHub: { publishWs: async (message: unknown) => { published.push(message) } },
    } as unknown as RouteDeps)
    const url = (id: string) => `/api/v1/tasks/${id}/dependencies`
    const get = (id: string) => app.inject({ method: 'GET', url: url(id) })
    const add = (id: string, dependsOnTaskIds: string[]) =>
      app.inject({ method: 'POST', url: url(id), payload: { dependsOnTaskIds } })

    assert.deepEqual((await get(release.id)).json().data, { taskId: release.id, dependencies: [], blocking: [] })
    const added = await add(release.id, [design.id, api.id])
    assert.equal(added.statusCode, 200, added.body)
    type Row = { id: string; key: string; title: string; projectName: string; type: unknown }
    const rows = added.json().data.dependencies as Row[]
    assert.deepEqual(rows.map((row) => [row.key, row.title, row.projectName]).sort(),
      [['ERP-1', 'Design', 'Home'], ['OPS-1', 'API', 'Ops']])
    assert.ok(rows.every((row) => row.type === null), 'no type is said, not left out')
    assert.deepEqual((await get(design.id)).json().data.blocking.map((row: Row) => row.key), ['ERP-2'])
    assert.match(JSON.stringify(published), /"dependencies"/)
    assert.doesNotMatch(JSON.stringify(published), /Design|ERP-1/, 'the announcement carries no content')
    const announced = published.length
    assert.equal((await add(release.id, [design.id])).statusCode, 200)
    assert.equal(published.length, announced, 'no change, no announcement')

    const circle = await add(design.id, [release.id])
    assert.equal(circle.statusCode, 409, circle.body)
    assert.equal(circle.json().error.code, 'DEPENDENCY_CYCLE')
    assert.deepEqual(circle.json().error.details.path.map((step: Row) => step.key), ['ERP-2', 'ERP-1'])
    const self = await add(design.id, [design.id])
    assert.deepEqual([self.statusCode, self.json().error.code], [400, 'DEPENDENCY_SELF'])
    const foreign = await add(design.id, [hidden.id])
    assert.deepEqual([foreign.statusCode, foreign.json().error.code], [404, 'DEPENDENCY_NOT_FOUND'])
    assert.doesNotMatch(foreign.body, /Hidden/)
    assert.equal((await add(design.id, [])).statusCode, 400)

    const removed = await app.inject({ method: 'DELETE', url: `${url(release.id)}/${design.id}` })
    assert.equal(removed.statusCode, 200, removed.body)
    assert.deepEqual(removed.json().data.dependencies.map((row: Row) => row.key), ['OPS-1'])
    assert.equal(await prisma.taskEvent.count({ where: { taskId: release.id, eventType: 'dependencies_changed' } }), 2)

    selectedTeam = otherTeam.id
    assert.equal((await get(release.id)).statusCode, 404)
    assert.equal((await add(release.id, [design.id])).statusCode, 404)
  } finally {
    await app.close()
    await prisma.organization.deleteMany({ where: { id: organizationId } })
    await prisma.user.deleteMany({ where: { id: userId } })
    await prisma.$disconnect()
  }
})
