import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import Fastify from 'fastify'
import { leaseTestPrisma, seedLeaseWorld } from '../../packages/executor-manage/test/lease-fixture.js'
import { registerDevMachineRoutes } from '../src/routes/dev-machines.js'
import { registerDevPlacementRoutes } from '../src/routes/dev-placement.js'
import type { RouteDeps } from '../src/routes/types.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('Dev HTTP settings, timed pause, resume and placement retain board and team authority', async () => {
  const prisma = leaseTestPrisma()
  const world = await seedLeaseWorld(prisma, { scope: 'private' })
  const app = Fastify()
  const taskId = randomUUID()
  let actor = world.adminContext
  const teamId = actor.tenant.teamId!
  const deps = { prisma, encryptionKeyRing: 'dev-http-fixture',
    requireActorContext: () => actor, requireUserActor: () => actor.actor.actorType === 'user',
    taskVisibilityFor: () => ({ accessibleProjectIds: [], actorUserId: actor.actor.actorId,
      includePublicProjects: true, teamId: actor.tenant.teamId }),
    personDisplays: { resolve: async () => [{ userId: world.adminId, displayName: 'Fixture owner' }] },
  } as unknown as RouteDeps
  try {
    await prisma.project.update({ where: { id: world.projectId }, data: { teamId, visibility: 'public' } })
    await prisma.task.create({ data: { id: taskId, organizationId: world.organizationId,
      projectId: world.projectId, title: 'Choose a machine' } })
    await prisma.teamMember.create({ data: { teamId, userId: world.adminId, role: 'owner' } })
    registerDevMachineRoutes(app, deps)
    registerDevPlacementRoutes(app, deps)
    const placement = '/api/v1/executors/dev/placement/' + taskId
    const url = '/api/v1/executors/' + world.executorId
    const preference = { platform: 'windows', pinnedMachineId: world.executorId }
    assert.equal((await app.inject({ url: url + '/dev-settings', method: 'PUT',
      payload: { maxSessions: 2 } })).json().data.maxSessions, 2)
    const paused = await app.inject({ url: url + '/dev-pause', method: 'POST',
      payload: { until: new Date(Date.now() + 60_000).toISOString() } })
    assert.equal(paused.statusCode, 200, paused.body)
    const inventory = await app.inject({ url: '/api/v1/executors/dev/machines' })
    assert.equal(inventory.json().data.machines[0].now.sessions.reason, 'work_paused')
    assert.equal((await app.inject({ url: url + '/dev-pause', method: 'DELETE' })).statusCode, 204)
    const edited = await app.inject({ url: placement, method: 'PUT', payload: preference })
    assert.equal(edited.statusCode, 200, edited.body)
    assert.deepEqual(edited.json().data.placement, preference)
    actor = world.memberContext
    const view = await app.inject({ url: placement })
    assert.equal(view.statusCode, 200, view.body)
    assert.equal(view.json().data.canEdit, false)
    assert.equal(view.json().data.placement.pinnedMachineId, null)
    assert.equal((await app.inject({ url: placement, method: 'PUT', payload: preference })).statusCode, 403)
    actor = { ...world.adminContext, tenant: { ...world.adminContext.tenant, teamId: randomUUID() as typeof teamId } }
    assert.equal((await app.inject({ url: placement })).statusCode, 404)
  } finally {
    await app.close()
    await prisma.task.deleteMany({ where: { id: taskId } })
    await prisma.project.update({ where: { id: world.projectId }, data: { teamId: null } })
    await world.cleanup()
    await prisma.$disconnect()
  }
})
