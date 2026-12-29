import assert from 'node:assert/strict'
import { generateKeyPairSync, randomUUID, sign } from 'node:crypto'
import test from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import Fastify from 'fastify'
import { leaseTestPrisma, seedLeaseWorld } from '../../packages/executor-manage/test/lease-fixture.js'
import { canonicalExecutorPayload, reportExecutorHeartbeat, setT3SessionList } from '@nessie/executor-manage'
import type { T3SessionsReport } from '@nessie/schemas'
import { encryptExecutorCommandJson, executorCommandDigest } from '../../packages/executor-manage/src/executor-command-codec.js'
import { commsSourceFixture } from '../../packages/team-admin/test/comms-source-fixture.js'
import { devThreadOrganizeTools } from '../src/mcp/tools/dev-thread-organize.js'
import type { McpToolContext } from '../src/mcp/tool-context.js'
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
    const expired = await app.inject({ url: url + '/dev-pause', method: 'POST',
      payload: { until: new Date(0).toISOString() } })
    assert.equal(expired.statusCode, 400, expired.body)
    assert.equal(expired.json().error.code, 'PAUSE_DEADLINE_PASSED')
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
    const organizeState = { settled: true, settledAt: at.toISOString(), archived: true, pinned: true,
      snoozed: true, snoozedUntil: new Date(+at + 86_400_000).toISOString(),
      group: { id: 'review', name: 'Review', color: 'blue' as const } }
    const snapshot = { environmentId: randomUUID(), more: false, rows: [
      { id: 'local-thread', title: 'Checkout', running: false, updatedAt: at.toISOString() },
      ...['second', 'third', 'fourth', 'fifth'].map(id => ({ id, title: id, running: false, updatedAt: at.toISOString() })),
      { id: 'archived-thread', title: 'Retained checkout', running: false, updatedAt: at.toISOString(), ...organizeState },
    ] }
    await prisma.executor.update({ where: { id: world.executorId }, data: { t3ConnectObservedAt: at } })
    await prisma.executorT3SessionFeed.update({ where: { executorId: world.executorId }, data: {
      digest: executorCommandDigest(snapshot),
      ciphertext: encryptExecutorCommandJson(deps.encryptionKeyRing, { key: feed.key, snapshot }),
    } })
    const listing = await app.inject({ url: '/api/v1/executors/dev/machines/t3-sessions?executorId=' + world.executorId })
    assert.equal(listing.statusCode, 200, listing.body)
    const listingEtag = String(listing.headers.etag ?? '')
    assert.match(listingEtag, /^W\/"t3l-[0-9a-f]{64}"$/)
    const unchanged = await app.inject({
      url: '/api/v1/executors/dev/machines/t3-sessions?executorId=' + world.executorId,
      headers: { 'if-none-match': listingEtag },
    })
    assert.equal(unchanged.statusCode, 304)
    assert.equal(unchanged.body, '')
    const listed = listing.json().data[0].snapshot.rows.find((row: { id: string }) => row.id === 'archived-thread')
    for (const [key, value] of Object.entries(organizeState)) assert.deepEqual(listed[key], value)
    const organize = () => app.inject({ url: url + '/t3-sessions/local-thread/organize', method: 'POST',
      payload: { action: 'ungroup' } })
    assert.deepEqual((await organize()).json().data, { ok: false, code: 'organize_unsupported' })
    const withoutGroups = { ...snapshot, supportsOrganize: true, supportsGroups: false }
    await prisma.executorT3SessionFeed.update({ where: { executorId: world.executorId }, data: {
      digest: executorCommandDigest(withoutGroups),
      ciphertext: encryptExecutorCommandJson(deps.encryptionKeyRing, { key: feed.key, snapshot: withoutGroups }),
    } })
    const updatedListing = await app.inject({
      url: '/api/v1/executors/dev/machines/t3-sessions?executorId=' + world.executorId,
      headers: { 'if-none-match': listingEtag },
    })
    assert.equal(updatedListing.statusCode, 200)
    assert.notEqual(String(updatedListing.headers.etag ?? ''), listingEtag)
    assert.deepEqual((await organize()).json().data, { ok: false, code: 'groups_unsupported' })

    // Drive the same signed heartbeat that delivers commands to a paired computer.
    const keys = generateKeyPairSync('ed25519')
    const machine = await prisma.executor.update({ where: { id: world.executorId }, data: {
      machinePublicKey: keys.publicKey.export({ format: 'der', type: 'spki' }).toString('base64url'),
    } })
    let lastHeartbeat = +at
    const heartbeat = (t3Sessions: T3SessionsReport, repeat = false) => {
      if (!repeat) lastHeartbeat = Math.max(Date.now(), lastHeartbeat + 1)
      const payload = { executorId: world.executorId, connectionEpoch: machine.activeConnectionEpoch.toString(),
        observedAt: new Date(lastHeartbeat).toISOString(), t3Sessions }
      const signature = sign(null, Buffer.from(canonicalExecutorPayload('nessie.executor.daemon.heartbeat.v1', payload)),
        keys.privateKey).toString('base64url')
      return reportExecutorHeartbeat(prisma, { ...payload, signature }, new Date(), deps.encryptionKeyRing)
    }
    const threads = snapshot.rows.slice(0, 5).map(row => row.id)
    const pin = (id: string) => app.inject({ url: url + '/t3-sessions/' + id + '/organize', method: 'POST',
      payload: { action: 'pin' } }).then(response => response.json().data)
    const pending = [pin(threads[0]!)]
    let previous = { key: feed.key, digest: executorCommandDigest(withoutGroups) }
    try {
      await waitForOrganize(prisma, world.executorId)
      for (const id of threads.slice(1)) {
        pending.push(pin(id))
        for (let attempt = 0; attempt < 100; attempt++) {
          const turns = await prisma.executorT3OrganizeTurn.count({ where: { executorId: world.executorId } })
          if (turns === pending.length) break
          await delay(25)
        }
      }
      // Keep the first action occupied longer than the old three-second wait.
      await delay(3_100)
      assert.deepEqual(await pin(threads[0]!), { ok: false, code: 'busy' })
      let sequence = -1n
      for (const [index, id] of threads.entries()) {
        await waitForOrganize(prisma, world.executorId)
        const command = (await heartbeat(previous)).t3SessionsRequest?.organize
        assert.equal(command?.threadId, id)
        assert.deepEqual(command?.input, { action: 'pin' })
        const observedAt = new Date().toISOString()
        const row = { ...snapshot.rows[index]!, pinned: true, pinnedAt: observedAt }
        const response = await heartbeat({
          ...previous, organized: { id: command!.id, result: { ok: true, observedAt, row } },
        }, true)
        previous = { key: feed.key, digest: response.t3SessionsRequest!.digest! }
        const result = await pending[index]!
        assert.equal(result.ok, true)
        assert.equal(result.row.id, id)
        assert.equal(result.row.pinned, true)
        assert.ok(BigInt(result.snapshotSequence) > sequence)
        sequence = BigInt(result.snapshotSequence)
      }
    } finally { await Promise.all(pending) }

    const consumed = await prisma.executorT3SessionFeed.findUniqueOrThrow({ where: { executorId: world.executorId } })
    assert.equal(consumed.organizeId, null)
    assert.equal(consumed.organizeRequest, null)
    assert.equal(consumed.organizeResult, null)
    assert.equal(consumed.organizeExpiresAt, null)

    const needsGroups = { ...withoutGroups, groupsAvailability: 'disabled' }
    await prisma.executorT3SessionFeed.update({ where: { executorId: world.executorId }, data: {
      digest: executorCommandDigest(needsGroups),
      ciphertext: encryptExecutorCommandJson(deps.encryptionKeyRing, { key: feed.key, snapshot: needsGroups }),
    } })
    assert.deepEqual((await organize()).json().data, { ok: false, code: 'groups_disabled' })

    const otherProject = await prisma.project.create({
      data: { organizationId: world.organizationId, name: 'Another team’s project' },
    })
    const otherTeam = await prisma.team.create({ data: { projectId: otherProject.id, name: 'Another team' } })
    const otherTask = await prisma.task.create({ data: {
      organizationId: world.organizationId, projectId: otherProject.id, title: 'Private ticket', status: 'review',
    } })
    const env = await prisma.devEnvironment.create({ data: {
      organizationId: world.organizationId, teamId: otherTeam.id, remoteEnvironmentId: snapshot.environmentId,
    } })
    const pendingHold = app.inject({ url: url + '/t3-sessions/local-thread/organize', method: 'POST',
      payload: { action: 'settle' } }).then(response => response.json().data)
    try {
      await waitForOrganize(prisma, world.executorId)
      const link = await prisma.devThreadLink.create({ data: {
        environmentId: env.id, threadId: 'local-thread', taskId: otherTask.id, teamId: otherTeam.id,
        projectId: otherProject.id, organizationId: world.organizationId, role: 'implementer', title: 'Hidden writer',
        agentId: world.agentId, runId: randomUUID(), remoteProjectId: 'demo', requestKey: randomUUID(),
        requestDigest: 'fixture', credentialDigest: 'fixture',
      } })
      assert.equal((await heartbeat({ key: feed.key, digest: executorCommandDigest(needsGroups) }))
        .t3SessionsRequest?.organize, undefined)
      assert.deepEqual(await pendingHold, { ok: false, code: 'denied' })
      const response = await app.inject({ url: url + '/t3-sessions/local-thread/organize', method: 'POST',
        payload: { action: 'archive' } })
      assert.deepEqual(response.json().data, { ok: false, code: 'denied' })
      assert.doesNotMatch(response.body, /Private ticket|Hidden writer/)
      await prisma.devThreadLink.delete({ where: { id: link.id } })
    } finally {
      await pendingHold
      await prisma.devThreadLink.deleteMany({ where: { environmentId: env.id } })
      await prisma.devEnvironment.delete({ where: { id: env.id } })
      await prisma.task.delete({ where: { id: otherTask.id } })
      await prisma.team.delete({ where: { id: otherTeam.id } })
      await prisma.project.delete({ where: { id: otherProject.id } })
    }

    const revoked = app.inject({ url: url + '/t3-sessions/local-thread/organize', method: 'POST',
      payload: { action: 'pin' } }).then(response => response.json().data)
    try {
      await waitForOrganize(prisma, world.executorId)
      await prisma.teamMember.deleteMany({ where: { teamId, userId: world.adminId } })
      const reply = await heartbeat({ key: feed.key, digest: executorCommandDigest(needsGroups) })
      assert.equal(reply.t3SessionsRequest?.organize, undefined)
      assert.deepEqual(await revoked, { ok: false, code: 'denied' })
    } finally {
      await prisma.teamMember.upsert({ where: { teamId_userId: { teamId, userId: world.adminId } },
        create: { teamId, userId: world.adminId, role: 'owner' }, update: {} })
      await revoked
    }

    for (const action of ['pause', 'opt-out']) {
      const active = pin('local-thread')
      await waitForOrganize(prisma, world.executorId)
      const waiting = pin('second')
      try {
        for (let attempt = 0; attempt < 100; attempt++) {
          if (await prisma.executorT3OrganizeTurn.count({ where: { executorId: world.executorId } }) === 2) break
          await delay(25)
        }
        if (action === 'opt-out') assert.equal(await setT3SessionList(prisma, actor, world.executorId, false), true)
        else assert.equal((await app.inject({ url: url + '/dev-pause', method: 'POST',
          payload: { until: new Date(Date.now() + 60_000).toISOString() } })).statusCode, 200)
        assert.deepEqual(await waiting, { ok: false, code: 'not_sent' })
        assert.deepEqual(await active, { ok: false, code: 'not_sent' })
      } finally {
        await Promise.all([active, waiting])
        if (action === 'pause') {
          await app.inject({ url: url + '/dev-pause', method: 'DELETE' })
          await heartbeat({ key: feed.key, digest: executorCommandDigest(needsGroups), snapshot: needsGroups })
        }
      }
    }

    assert.equal(await setT3SessionList(prisma, actor, world.executorId, true), true)
    const resumed = await prisma.executorT3SessionFeed.findUniqueOrThrow({ where: { executorId: world.executorId } })
    assert.equal(resumed.ciphertext, null)
    const first = pin('local-thread')
    try {
      await delay(200)
      const report = { key: resumed.key, digest: executorCommandDigest(needsGroups) }
      await heartbeat({ ...report, snapshot: needsGroups })
      await waitForOrganize(prisma, world.executorId)
      const command = (await heartbeat(report)).t3SessionsRequest?.organize
      assert.ok(command)
      const observedAt = new Date().toISOString()
      await heartbeat({ ...report, organized: { id: command.id, result: {
        ok: true, observedAt, row: { ...snapshot.rows[0]!, pinned: true },
      } } })
      assert.equal((await first).ok, true)
    } finally { await first }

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

dbTest('coding-sessions MCP organizes as the admitted UOA member and requires execute scope', async t => {
  const fixture = await commsSourceFixture(t)
  const { prisma, org, team, people, deps } = fixture
  const { actor, raw } = await fixture.identity(0)
  const owner = people[0]!
  const at = new Date()
  const machine = await prisma.executor.create({ data: { organizationId: org.id, pairingOwnerUserId: owner.id,
    pairingTeamId: team.id, label: 'MCP fixture computer', scopeKind: 'private', status: 'online', lastSeenAt: at,
    t3ConnectObservedAt: at } })
  const encryption = 'organize-mcp-fixture'
  try {
    assert.equal(await setT3SessionList(prisma, actor, machine.id, true), true)
    const feed = await prisma.executorT3SessionFeed.findUniqueOrThrow({ where: { executorId: machine.id } })
    const snapshot = { environmentId: randomUUID(), more: false, supportsOrganize: true, supportsGroups: false,
      rows: [{ id: 'fixture-thread', title: 'MCP', running: false, updatedAt: at.toISOString() }] }
    await prisma.executorT3SessionFeed.update({ where: { executorId: machine.id }, data: {
      digest: executorCommandDigest(snapshot),
      ciphertext: encryptExecutorCommandJson(encryption, { key: feed.key, snapshot }),
    } })
    const context = { prisma, actorContext: raw, humanAuthority: deps.humanAuthority, encryptionKeyRing: encryption,
      taskVisibilityFor: () => ({}), personDisplays: {}, scopes: ['coding_sessions_execute'] } as unknown as McpToolContext
    const tool = devThreadOrganizeTools().find(item => item.name === 'nessie_dev_thread_group')!
    const input = { target: { executorId: machine.id, threadId: 'fixture-thread' }, change: { action: 'ungroup' } }
    assert.equal(tool.requiredScope, 'coding_sessions_execute')
    await assert.rejects(() => tool.run({ ...context, scopes: ['coding_sessions_read'] }, input))
    const result = await tool.run(context, input)
    assert.deepEqual(result, { ok: false, code: 'groups_unsupported',
      message: "Thread Groups are unsupported by this computer's T3 Code version." })
    const group = { id: 'visible', name: 'Visible group', color: 'blue' as const }
    const writable = { ...snapshot, supportsGroups: true, rows: [{ ...snapshot.rows[0]!, group }] }
    const digest = executorCommandDigest(writable)
    const keys = generateKeyPairSync('ed25519')
    const paired = await prisma.executor.update({ where: { id: machine.id }, data: {
      machinePublicKey: keys.publicKey.export({ format: 'der', type: 'spki' }).toString('base64url'),
    } })
    await prisma.executorT3SessionFeed.update({ where: { executorId: machine.id }, data: {
      digest, ciphertext: encryptExecutorCommandJson(encryption, { key: feed.key, snapshot: writable }),
    } })
    const heartbeat = (t3Sessions: T3SessionsReport) => {
      const payload = { executorId: machine.id, connectionEpoch: paired.activeConnectionEpoch.toString(),
        observedAt: new Date().toISOString(), t3Sessions }
      const signature = sign(null, Buffer.from(canonicalExecutorPayload('nessie.executor.daemon.heartbeat.v1', payload)),
        keys.privateKey).toString('base64url')
      return reportExecutorHeartbeat(prisma, { ...payload, signature }, new Date(), encryption, deps.humanAuthority)
    }
    const assign = tool.run(context, { target: input.target, change: { action: 'group', group } })
    try {
      await waitForOrganize(prisma, machine.id)
      const request = { key: feed.key, digest }
      const received = await heartbeat(request)
      const command = received.t3SessionsRequest?.organize
      assert.ok(command)
      await heartbeat({ ...request, organized: { id: command.id, result: {
        ok: true, row: writable.rows[0]!, observedAt: new Date().toISOString(),
      } } })
      const confirmed = await assign as { group?: typeof group }
      assert.deepEqual(confirmed.group, group)
    } finally { await assign }
  } finally { await prisma.executor.delete({ where: { id: machine.id } }) }
})

async function waitForOrganize(prisma: ReturnType<typeof leaseTestPrisma>, executorId: string) {
  for (let attempt = 0; attempt < 100; attempt++) {
    if (await prisma.executorT3SessionFeed.count({ where: { executorId, organizeId: { not: null } } })) return
    await delay(25)
  }
  assert.fail('No organization command was queued')
}

dbTest('Dev machines read batches DB queries in O(1) across multiple machines', async () => {
  const prisma = leaseTestPrisma()
  const world = await seedLeaseWorld(prisma, { scope: 'private' })
  const extraIds: string[] = []
  const app = Fastify()
  const actor = world.adminContext
  const teamId = actor.tenant.teamId!
  const deps = { prisma, encryptionKeyRing: 'dev-batch-fixture',
    requireActorContext: () => actor, requireUserActor: () => actor.actor.actorType === 'user',
    taskVisibilityFor: () => ({ accessibleProjectIds: [], actorUserId: actor.actor.actorId,
      includePublicProjects: true, teamId }),
    personDisplays: { resolve: async () => [{ userId: world.adminId, displayName: 'Fixture owner' }] },
  } as unknown as RouteDeps
  try {
    await prisma.teamMember.create({ data: { teamId, userId: world.adminId, role: 'owner' } })
    registerDevMachineRoutes(app, deps)
    const countQueries = async (run: () => Promise<void>) => {
      let queries = 0
      type QueryRaw = typeof prisma.$queryRaw
      const ext = prisma.$extends({
        query: {
          $allModels: {
            async $allOperations({ args, query }) {
              queries++
              return query(args)
            },
          },
        },
      })
      ;(deps as { prisma: unknown }).prisma = ext
      const origExtQueryRaw = (ext as unknown as { $queryRaw: QueryRaw }).$queryRaw.bind(ext)
      ;(ext as unknown as { $queryRaw: QueryRaw }).$queryRaw = ((...args: Parameters<QueryRaw>) => {
        queries++
        return origExtQueryRaw(...args)
      }) as QueryRaw
      try { await run() } finally { (deps as { prisma: unknown }).prisma = prisma }
      return queries
    }
    const q1 = await countQueries(async () => {
      const res = await app.inject({ url: '/api/v1/executors/dev/machines' })
      assert.equal(res.statusCode, 200, res.body)
      assert.equal(res.json().data.machines.length, 1)
    })
    const now = new Date()
    for (let i = 0; i < 7; i++) {
      const created = await prisma.executor.create({ data: {
        organizationId: world.organizationId,
        pairingOwnerUserId: world.adminId,
        pairingTeamId: teamId,
        label: `Batched machine ${i + 1}`,
        scopeKind: 'private',
        status: 'online',
        lastSeenAt: now,
      } })
      extraIds.push(created.id)
    }
    const q8 = await countQueries(async () => {
      const res = await app.inject({ url: '/api/v1/executors/dev/machines' })
      assert.equal(res.statusCode, 200, res.body)
      assert.equal(res.json().data.machines.length, 8)
    })
    // Adding 7 more machines must NOT multiply DB round-trips linearly (previously +50+ queries).
    assert.ok(q8 <= q1 + 4, `Expected O(1) batched queries across 8 machines: q1=${q1}, q8=${q8}`)
  } finally {
    await app.close()
    if (extraIds.length) await prisma.executor.deleteMany({ where: { id: { in: extraIds } } })
    await world.cleanup()
    await prisma.$disconnect()
  }
})
