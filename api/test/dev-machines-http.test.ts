import assert from 'node:assert/strict'
import { generateKeyPairSync, randomUUID, sign } from 'node:crypto'
import test from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import Fastify from 'fastify'
import { leaseTestPrisma, seedLeaseWorld } from '../../packages/executor-manage/test/lease-fixture.js'
import { canonicalExecutorPayload, reportExecutorHeartbeat, setT3SessionList } from '@nessie/executor-manage'
import type { T3SessionsReport } from '@nessie/schemas'
import { encryptExecutorCommandJson, executorCommandDigest } from '../../packages/executor-manage/src/executor-command-codec.js'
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
    // An older computer can still list its rows. It cannot receive a write it never advertised.
    assert.equal(await setT3SessionList(prisma, actor, world.executorId, true), true)
    const feed = await prisma.executorT3SessionFeed.findUniqueOrThrow({ where: { executorId: world.executorId } })
    const at = new Date()
    const snapshot = { environmentId: randomUUID(), more: false,
      rows: [{ id: 'local-thread', title: 'Checkout', running: false, updatedAt: at.toISOString() }] }
    await prisma.executor.update({ where: { id: world.executorId }, data: { t3ConnectObservedAt: at } })
    await prisma.executorT3SessionFeed.update({ where: { executorId: world.executorId }, data: {
      digest: executorCommandDigest(snapshot),
      ciphertext: encryptExecutorCommandJson(deps.encryptionKeyRing, { key: feed.key, snapshot }),
    } })
    const organize = () => app.inject({ url: url + '/t3-sessions/local-thread/organize', method: 'POST',
      payload: { action: 'ungroup' } })
    assert.deepEqual((await organize()).json().data, { ok: false, code: 'organize_unsupported' })
    const withoutGroups = { ...snapshot, supportsOrganize: true, supportsGroups: false }
    await prisma.executorT3SessionFeed.update({ where: { executorId: world.executorId }, data: {
      digest: executorCommandDigest(withoutGroups),
      ciphertext: encryptExecutorCommandJson(deps.encryptionKeyRing, { key: feed.key, snapshot: withoutGroups }),
    } })
    assert.deepEqual((await organize()).json().data, { ok: false, code: 'groups_unsupported' })

    // Drive the same signed heartbeat that delivers commands to a paired computer.
    const keys = generateKeyPairSync('ed25519')
    const machine = await prisma.executor.update({ where: { id: world.executorId }, data: {
      machinePublicKey: keys.publicKey.export({ format: 'der', type: 'spki' }).toString('base64url'),
    } })
    let lastHeartbeat = +at
    const heartbeat = (t3Sessions: T3SessionsReport) => {
      lastHeartbeat = Math.max(Date.now(), lastHeartbeat + 1)
      const payload = { executorId: world.executorId, connectionEpoch: machine.activeConnectionEpoch.toString(),
        observedAt: new Date(lastHeartbeat).toISOString(), t3Sessions }
      const signature = sign(null, Buffer.from(canonicalExecutorPayload('nessie.executor.daemon.heartbeat.v1', payload)),
        keys.privateKey).toString('base64url')
      return reportExecutorHeartbeat(prisma, { ...payload, signature }, new Date(), deps.encryptionKeyRing)
    }
    const pending = app.inject({ url: url + '/t3-sessions/local-thread/organize', method: 'POST',
      payload: { action: 'pin' } }).then(response => response.json().data)
    try {
      for (let attempt = 0; attempt < 100; attempt++) {
        if (await prisma.executorT3SessionFeed.count({ where: { executorId: world.executorId, organizeId: { not: null } } }))
          break
        await delay(25)
      }
      const previous = { key: feed.key, digest: executorCommandDigest(withoutGroups) }
      const command = (await heartbeat(previous)).t3SessionsRequest?.organize
      assert.equal(command?.threadId, 'local-thread')
      assert.deepEqual(command?.input, { action: 'pin' })
      const observedAt = new Date().toISOString()
      const row = { ...snapshot.rows[0]!, pinned: true, pinnedAt: observedAt }
      await heartbeat({ ...previous, organized: { id: command!.id, result: { ok: true, observedAt, row } } })
      assert.deepEqual(await pending, { ok: true, observedAt,
        row: { ...row, canOrganize: true, supportsGroups: false, supportsArchive: false, ticketHold: null } })
    } finally { await pending }

    actor = world.memberContext
    assert.deepEqual((await organize()).json().data, { ok: false, code: 'gone' })
    const view = await app.inject({ url: placement })
    assert.equal(view.statusCode, 200, view.body)
    assert.equal(view.json().data.canEdit, false)
    assert.equal(view.json().data.placement.pinnedMachineId, null)
    assert.equal((await app.inject({ url: placement, method: 'PUT', payload: preference })).statusCode, 403)
    actor = { ...world.adminContext, tenant: { ...world.adminContext.tenant, teamId: randomUUID() as typeof teamId } }
    assert.equal((await app.inject({ url: placement })).statusCode, 404)
    assert.deepEqual((await organize()).json().data, { ok: false, code: 'gone' })
  } finally {
    await app.close()
    await prisma.task.deleteMany({ where: { id: taskId } })
    await prisma.project.update({ where: { id: world.projectId }, data: { teamId: null } })
    await world.cleanup()
    await prisma.$disconnect()
  }
})
