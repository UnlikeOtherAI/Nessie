import assert from 'node:assert/strict'
import { generateKeyPairSync, randomUUID, sign } from 'node:crypto'
import test from 'node:test'
import { assertRunAdmission, executorCodingSessionOwnerKey, recordManualStartDelivery } from '@nessie/db'
import { getExecutorAccessView } from '../src/executor-records.js'
import { changeAgentSessionPause } from '../src/dev-agent-session.js'
import { reserveDevThread } from '../src/dev-thread-admission.js'
import { devRunningCount } from '../src/dev-machine-state.js'
import { devSessionInputPaused, reconcileDevStart, reserveDevStart } from '../src/dev-session-slots.js'
import { readDevAgentCapacity, type DevAllowanceObservation } from '../src/dev-agent-capacity.js'
import { encryptExecutorCommandJson } from '../src/executor-command-codec.js'
import { setT3SessionList, readT3SessionLists } from '../src/t3-local-sessions.js'
import { devMachineSettings, readDevMachines } from '../src/dev-machines.js'
import { setExecutorAgentAccess } from '../src/executor-direct-access.js'
import { changeDevPause } from '../src/dev-pause.js'
import { exchangeSessionActions, prepareSessionActions } from '../src/executor-session-actions.js'
import { createExecutorCommand, pollExecutorCommandInTransaction } from '../src/executor-commands.js'
import { markExecutorCommandUnknownOutcome, readExecutorCommandResult } from '../src/executor-command-results.js'
import { canonicalExecutorPayload, STANDALONE_T3_BRIDGE_VERSION } from '@nessie/schemas'
import { reportExecutorHeartbeat } from '../src/executor-daemon.js'
import { CODING_SESSIONS_FACTS, launchLocalApps, leaseTestPrisma, seedLeaseWorld } from './lease-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip
const secret = 'dev-machine-fixture-key'
dbTest('machine administrators can edit and pause only inside the pairing team', async () => {
  const db = leaseTestPrisma()
  const world = await seedLeaseWorld(db, { scope: 'private' })
  try {
    const { adminContext, memberContext, executorId } = world
    await db.teamMember.create({ data: { teamId: adminContext.tenant.teamId!, userId: world.adminId, role: 'owner' } })
    const otherTeam = await db.team.create({ data: { projectId: world.projectId, name: 'Second team' } })
    try {
      const outside = { ...adminContext, tenant: { ...adminContext.tenant, teamId: otherTeam.id } }
      assert.equal((await devMachineSettings(db, secret, adminContext, executorId, { maxSessions: 3 }))?.maxSessions, 3)
      for (const reader of [memberContext, outside]) {
        assert.equal(await devMachineSettings(db, secret, reader, executorId, { maxSessions: 5 }), null)
        assert.equal(await changeDevPause(db, secret, reader, executorId, { until: null }), null)
        assert.deepEqual(await readDevMachines(db, secret, reader), [])
      }
      const sessionId = randomUUID()
      await db.executorHostSession.create({ data: { executorId, sessionId, ownerKey: 'sha256:' + 'a'.repeat(64),
        title: 'Run unit tests', agent: 'codex', root: 'repo', status: 'working', reportedAt: new Date(),
        requestedUntil: new Date(0) } })
      assert.equal(await devMachineSettings(db, secret, world.holderContext, executorId, { maxSessions: 9 }), null)
      assert.equal(await changeDevPause(db, secret, world.holderContext, executorId, { until: null }), null)
      const [personal] = await readDevMachines(db, secret, world.holderContext)
      assert.equal(personal?.sessions.running, 1)
      assert.deepEqual(personal?.work, [])
      assert.equal((await readDevMachines(db, secret, adminContext))[0]?.work[0]?.sessionId, sessionId)
      await devMachineSettings(db, secret, adminContext, executorId, { kind: 'team' })
      assert.equal((await readDevMachines(db, secret, world.holderContext))[0]?.work[0]?.sessionId, sessionId)
      await db.teamMember.create({ data: { teamId: adminContext.tenant.teamId!,
        userId: world.memberId, role: 'admin' } })
      const edited = await devMachineSettings(db, secret, memberContext, executorId, { maxSessions: 2 })
      assert.equal(edited?.maxSessions, 2)
      assert.ok((await changeDevPause(db, secret, adminContext, executorId, { until: null }))?.pause)
      assert.equal((await readDevMachines(db, secret, adminContext))[0]?.now.sessions.reason, 'work_paused')
      const now = new Date()
      const actions = await prepareSessionActions(db, executorId, undefined, now)
      const offers = await db.$transaction(tx => exchangeSessionActions(tx, executorId, secret, actions, [], now))
      assert.equal(offers.length, 1)
      assert.equal(offers[0]?.kind, 'interrupt')
      assert.equal(offers[0]?.sessionId, sessionId)
      assert.ok((await changeDevPause(db, secret, adminContext, executorId, null))?.resumed)
    } finally { await db.team.delete({ where: { id: otherTeam.id } }) }
  } finally { await world.cleanup(); await db.$disconnect() }
})

dbTest('local T3 sessions respect the pairing owner’s opt-out after discovery', async () => {
  const db = leaseTestPrisma()
  const world = await seedLeaseWorld(db, { scope: 'private' })
  try {
    const { adminContext: owner, executorId, holderContext: shared } = world
    await db.teamMember.create({ data: { teamId: owner.tenant.teamId!, userId: world.adminId, role: 'owner' } })
    const outside = { ...owner, tenant: { ...owner.tenant, teamId: randomUUID() } }
    assert.equal((await readT3SessionLists(db, secret, owner, executorId))[0]?.enabled, false)
    assert.equal(await setT3SessionList(db, owner, executorId, true), true)
    const first = await db.executorT3SessionFeed.findUniqueOrThrow({ where: { executorId } })
    for (const reader of [shared, outside]) {
      assert.deepEqual(await readT3SessionLists(db, secret, reader, executorId), [])
      assert.equal(await setT3SessionList(db, reader, executorId, false), false)
    }
    assert.equal((await readT3SessionLists(db, secret, owner))[0]?.enabled, true)
    await db.executor.update({ where: { id: executorId }, data: {
      t3ConnectHost: 'studio.t3coderelay.com', t3ConnectObservedAt: new Date(),
    } })
    await db.executorT3SessionFeed.update({ where: { executorId }, data: {
      digest: 'previous-list', ciphertext: 'previous-encrypted-list',
    } })
    assert.equal(await setT3SessionList(db, owner, executorId, false), true)
    const disabled = await db.executorT3SessionFeed.findUniqueOrThrow({ where: { executorId } })
    assert.equal(disabled.requestedUntil, null)
    assert.equal(disabled.digest, null)
    assert.equal(disabled.ciphertext, null)
    assert.equal((await readT3SessionLists(db, secret, owner))[0]?.enabled, false)
    assert.equal(await setT3SessionList(db, owner, executorId, true), true)
    assert.notEqual((await db.executorT3SessionFeed.findUniqueOrThrow({ where: { executorId } })).key, first.key)
  } finally { await world.cleanup(); await db.$disconnect() }
})

dbTest('whole-machine agent control needs a separate same-team grant and stops on removal', async () => {
  const db = leaseTestPrisma()
  const world = await seedLeaseWorld(db, { scope: 'private' })
  try {
    const { executorId, agentId, adminContext } = world
    await db.teamMember.create({ data: { teamId: adminContext.tenant.teamId!, userId: world.adminId, role: 'owner' } })
    const pause = () => changeDevPause(db, secret, adminContext, executorId, { until: null }, agentId)
    const assign = (state: 'allowed' | 'denied', manageDevWork?: boolean) =>
      setExecutorAgentAccess(db, adminContext, { executorId, agentId, state, manageDevWork }, async () => {})
    assert.equal(await pause(), null)
    await assert.rejects(assign('allowed', true), /unavailable in this team/)
    await db.agent.update({ where: { id: agentId }, data: { teamId: adminContext.tenant.teamId } })
    const readsManagement = async () => (await getExecutorAccessView(db, adminContext, executorId))
      ?.privateAssignments?.some(a => a.principalKind === 'agent' && a.agentId === agentId && a.manageDevWork) ?? false
    await assign('allowed', true)
    assert.equal(await readsManagement(), true)
    await assign('allowed', false)
    assert.equal(await readsManagement(), false)
    await assign('allowed', true)
    assert.ok((await pause())?.pause)
    await assign('denied')
    assert.equal(await readsManagement(), false)
    assert.equal(await pause(), null)
  } finally { await world.cleanup(); await db.$disconnect() }
})

async function nativeStart(world: Awaited<ReturnType<typeof seedLeaseWorld>>,
  launch: Awaited<ReturnType<typeof launchLocalApps>>, key: string, directArgs?: Record<string, unknown>) {
  const db = world.prisma
  const binding = launch.bindings.find(entry => entry.operationKey === 'mcp.call')!
  const payload = directArgs
    ? { runId: launch.run.id, args: { server: 't3-code', tool: 't3_thread_start', arguments: directArgs } }
    : { owner: { actorUserId: world.holderId, agentId: world.agentId }, runId: launch.run.id,
      args: { server: CODING_SESSIONS_FACTS.serverName, tool: 'session_start', arguments: {} } }
  const job = await db.queueJob.create({ data: { topic: 'executor.command', status: 'processing', payload: {},
    idempotencyKey: `lease-test:${world.executorId}:${key}` } })
  const call = await db.toolCall.create({ data: { runId: launch.run.id, agentId: world.agentId,
    startedAt: new Date(),
    toolName: 'coding_session_start', inputSummary: '', executorBindingId: binding.bindingId } })
  const commandId = randomUUID()
  await db.$transaction(async tx => {
    const origin = await recordManualStartDelivery(tx, world.holderContext, { agentId: world.agentId },
      { kind: 'computer_launch', subjectId: world.threadId, actionKey: launch.message.id })
    await tx.run.update({ where: { id: launch.run.id }, data: { triggerDeliveryId: origin.triggerDeliveryId } })
    await assertRunAdmission(tx, { runId: launch.run.id, agentId: world.agentId, threadId: world.threadId,
      messageId: launch.message.id, actorContext: world.holderContext })
    await createExecutorCommand(tx, { commandId, bindingId: binding.bindingId,
      actorContext: world.holderContext, encryptionSecret: secret, expiresAt: new Date(Date.now() + 60_000),
      queueJobId: job.id, toolCallId: call.id, payload })
  })
  return commandId
}

dbTest('two independent native command deliveries compete for one available slot', async () => {
  const db = leaseTestPrisma()
  const world = await seedLeaseWorld(db, { scope: 'private', pairingOwner: 'holder', codingSessions: true })
  try {
    const launch = await launchLocalApps(world)
    const ids = [await nativeStart(world, launch, 'first'), await nativeStart(world, launch, 'second')]
    const offers = await Promise.all(ids.map(commandId => db.$transaction(tx =>
      pollExecutorCommandInTransaction(tx, secret, world.executorId, new Date(),
        { commandId, actorContext: world.holderContext }))))
    assert.equal(offers.filter(Boolean).length, 1)
    const refused = ids[offers.indexOf(null)]!
    assert.equal((await readExecutorCommandResult(db, secret, refused, world.holderContext))?.code, 'slots_full')
  } finally { await world.cleanup(); await db.$disconnect() }
})

dbTest('a T3 receipt races native delivery for the last slot and a replay is charged once', async () => {
  const db = leaseTestPrisma()
  const world = await seedLeaseWorld(db, { scope: 'private', pairingOwner: 'holder', codingSessions: true })
  try {
    const launch = await launchLocalApps(world)
    const commandId = await nativeStart(world, launch, 'mixed')
    const organizationId = world.organizationId
    const teamId = world.holderContext.tenant.teamId!
    const catalog = await db.mcpCatalogEntry.create({ data: { name: randomUUID(), label: 'Test', description: '',
      protocol: 'http', authMethod: 'oauth2', createdBy: world.holderId, defaultTransportConfig: {} } })
    try {
      const t3ConnectHost = 'fixture-t3.example.test'
      await db.executor.update({ where: { id: world.executorId },
        data: { t3ConnectHost, t3ConnectObservedAt: new Date() } })
      const instance = await db.mcpServerInstance.create({ data: { organizationId, catalogEntryId: catalog.id,
        scopeType: 'user', scopeId: world.holderId, installedBy: world.holderId, lifecycleState: 'active',
        transportConfig: { url: `https://${t3ConnectHost}/mcp` } } })
      const env = await db.devEnvironment.create({ data: { organizationId, teamId, instanceId: instance.id,
        machineId: world.executorId } })
      const task = await db.task.create({ data: { organizationId, projectId: world.projectId, title: 'Mixed race' } })
      const data = { organizationId, teamId, taskId: task.id, projectId: world.projectId, environmentId: env.id,
        requestKey: randomUUID(), remoteProjectId: 'demo', role: 'implementer', title: 'Test', requestDigest: 'test',
        credentialDigest: 'first', agentId: world.agentId, runId: launch.run.id }
      const reserve = () => reserveDevThread(db, secret, { ...env, instanceId: instance.id }, world.holderId, data)
      let release!: () => void
      const held = new Promise<void>(resolve => { release = resolve })
      let offered!: () => void
      const ready = new Promise<void>(resolve => { offered = resolve })
      const native = db.$transaction(async tx => {
        try {
          const result = await pollExecutorCommandInTransaction(tx, secret, world.executorId, new Date(),
            { commandId, actorContext: world.holderContext })
          assert.ok(result)
          offered()
          await held
        } finally { offered() }
      })
      await ready
      let error: unknown
      let finished = false
      const racing = reserve().catch(e => { error = e }).finally(() => { finished = true })
      try {
        // Release only when PostgreSQL confirms the second transaction is waiting on our executor lock.
        const deadline = Date.now() + 2000
        while (!finished && Date.now() < deadline) {
          const [row] = await db.$queryRaw<{ blocked: boolean }[]>`SELECT EXISTS (
            SELECT FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'
              AND query LIKE 'SELECT id FROM executors WHERE id = %FOR NO KEY UPDATE'
          ) AS blocked`
          if (row?.blocked) break
          await new Promise(resolve => setTimeout(resolve, 10))
        }
      } finally { release() }
      await Promise.all([native, racing])
      assert.match(String(error), /slots_full/)
      assert.equal(await devRunningCount(db, world.executorId), 1)
      await devMachineSettings(db, secret, world.adminContext, world.executorId, { maxSessions: 2 })
      const receipt = await reserve()
      assert.equal((await reserve()).id, receipt.id)
      assert.equal(await devRunningCount(db, world.executorId), 2)
    } finally {
      await db.mcpServerInstance.deleteMany({ where: { catalogEntryId: catalog.id } })
      await db.mcpCatalogEntry.delete({ where: { id: catalog.id } })
    }
  } finally { await world.cleanup(); await db.$disconnect() }
})

dbTest('an agent can pause and resume only the session of its own bound coding identity', async () => {
  const db = leaseTestPrisma()
  const world = await seedLeaseWorld(db, { scope: 'private', pairingOwner: 'holder', codingSessions: true })
  try {
    const { executorId, agentId } = world
    const { run } = await launchLocalApps(world)
    const targets = [randomUUID(), randomUUID()]
    for (const [i, sessionId] of targets.entries()) {
      const ownerKey = executorCodingSessionOwnerKey(executorId, { actorUserId: world.holderId,
        agentId: i === 0 ? agentId : randomUUID() })
      await db.executorHostSession.create({ data: { executorId, sessionId, ownerKey,
        title: 'Own turn', agent: 'codex', root: 'repo', status: 'working', reportedAt: new Date(),
        requestedUntil: new Date(0) } })
    }
    const control = (sessionId: string, value: { until: null } | null) =>
      changeAgentSessionPause(db, world.holderContext, { executorId, sessionId, agentId, runId: run.id }, value)
    const paused = (sessionId: string) => db.$transaction(tx =>
      devSessionInputPaused(tx, executorId, sessionId, new Date()))
    assert.equal(await control(targets[1]!, { until: null }), false)
    assert.equal(await control(targets[0]!, { until: null }), true)
    assert.equal(await paused(targets[0]!), true)
    assert.equal(await paused(targets[1]!), false)
    assert.equal(await control(targets[0]!, null), true)
    assert.equal(await paused(targets[0]!), false)
  } finally { await world.cleanup(); await db.$disconnect() }
})

dbTest('agent capacity projects fresh totals and opaque allowances without account or process identity', async () => {
  const db = leaseTestPrisma()
  const world = await seedLeaseWorld(db, { scope: 'private' })
  try {
    const now = new Date()
    const capturedAt = now.toISOString()
    const account = 'private@example.test'
    const snapshot = { capturedAt, os: 'windows', processor: 'fixture', cores: 16, cpu: 23, gpu: null,
      history: [], memoryUsedBytes: 2 ** 30, memoryTotalBytes: 32 * 2 ** 30, diskUsedBytes: null,
      diskTotalBytes: null, uptimeSeconds: 10, processes: [{ pid: 1, name: 'private-process', cpu: 2, memoryBytes: 10 }],
      subscriptions: [{ provider: 'codex', account, plan: null, status: 'ready', checkedAt: capturedAt,
        windows: [{ id: 'a', kind: 'weekly', remainingPercent: 81, resetsAt: null }] }] }
    await db.executor.update({ where: { id: world.executorId }, data: {
      monitorCiphertext: encryptExecutorCommandJson(secret, snapshot), monitorObservedAt: now, lastSeenAt: now,
    } })
    const teamId = world.adminContext.tenant.teamId!
    await db.teamMember.createMany({ data: [world.adminId, world.holderId].map(userId => ({ teamId, userId })) })
    const peek = (actor = world.adminContext, time = now) =>
      readDevAgentCapacity(db, secret, actor, world.agentId, time, [], null, undefined, true)
    const lease = async () => (await db.executor.findUniqueOrThrow({ where: { id: world.executorId },
      select: { monitorRequestedUntil: true } })).monitorRequestedUntil
    assert.deepEqual(await peek(world.holderContext), [])
    assert.equal(await lease(), null)
    const rule = { teamId, subject: world.adminId, section: 'dev' }
    await db.teamSectionRule.create({ data: { ...rule, allowed: false } })
    assert.deepEqual(await peek(), [])
    assert.equal(await lease(), null)
    await db.teamSectionRule.delete({ where: { teamId_subject_section: rule } })
    const rows = await peek()
    assert.equal(rows[0]?.load?.cpu, 23)
    assert.equal(rows[0]?.sessions.limit, 4)
    assert.equal(rows[0]?.allowances[0]?.remainingPercent, 81)
    assert.equal(JSON.stringify(rows).includes(account), false)
    assert.equal(JSON.stringify(rows).includes('private-process'), false)
    const observe = async (ownerId = world.adminId) => {
      const readings: DevAllowanceObservation[] = []
      await readDevAgentCapacity(db, secret, world.adminContext, world.agentId, now, [world.executorId], null,
        [{ machineId: world.executorId, ownerId, observe: reading => readings.push(reading) }], true)
      return readings
    }
    assert.equal((await observe())[0]?.shared, 'unknown')
    const accountKey = 'account-fingerprint'
    const identified = { ...snapshot, subscriptions: [{ ...snapshot.subscriptions[0], accountKey,
      windows: [...snapshot.subscriptions[0]!.windows, { id: 'b', kind: 'session', remainingPercent: 10, resetsAt: null }] }] }
    await db.executor.update({ where: { id: world.executorId }, data: {
      monitorCiphertext: encryptExecutorCommandJson(secret, identified),
    } })
    assert.deepEqual(await observe(world.holderId), [])
    const differentOwner: DevAllowanceObservation[] = []
    const pairingOwner: DevAllowanceObservation[] = []
    await readDevAgentCapacity(db, secret, world.adminContext, world.agentId, now, [world.executorId], null, [
      { machineId: world.executorId, ownerId: world.holderId, observe: reading => differentOwner.push(reading) },
      { machineId: world.executorId, ownerId: world.adminId, observe: reading => pairingOwner.push(reading) },
    ], true)
    assert.deepEqual(differentOwner, [])
    assert.equal(pairingOwner[0]?.remainingPercent, 10)
    const observations = await observe()
    assert.equal(observations[0]?.remainingPercent, 10)
    assert.equal(observations[0]?.checkedAt, capturedAt)
    assert.notEqual(observations[0]?.shared, 'unknown')
    assert.deepEqual(observations, await observe())
    assert.ok(!JSON.stringify(observations).includes(accountKey) && !JSON.stringify(observations).includes(account))
    await db.executor.update({ where: { id: world.executorId }, data: {
      monitorCiphertext: encryptExecutorCommandJson(secret, { ...identified, subscriptionsIncomplete: true,
        subscriptions: [...identified.subscriptions, { ...snapshot.subscriptions[0], windows: [], status: 'unavailable' }] }),
    } })
    const incomplete = await observe()
    assert.equal(incomplete[0]?.subscriptionsIncomplete, true)
    assert.equal(incomplete[1]?.remainingPercent, null)
    const [stale] = await peek(world.adminContext, new Date(+now + 30_001))
    assert.equal(stale?.load, null)
    assert.deepEqual(stale?.allowances, [])
    await db.agent.update({ where: { id: world.agentId }, data: { toolPolicy: {} } })
    assert.deepEqual(await readDevAgentCapacity(db, secret, world.adminContext, world.agentId, now), [])
  } finally { await world.cleanup(); await db.$disconnect() }
})

dbTest('direct T3 starts reserve one host slot, reconcile by identity and refuse stale load or owner pause', async () => {
  const db = leaseTestPrisma()
  const world = await seedLeaseWorld(db, { scope: 'private', pairingOwner: 'holder', codingSessions: true })
  const now = new Date()
  try {
    const launch = await launchLocalApps(world)
    const first = await nativeStart(world, launch, 'direct-one')
    const second = await nativeStart(world, launch, 'direct-two')
    const { executorId } = world
    const binding = { executorId, ticketWorkId: null, operationKey: 'mcp.call', capabilityRevision: { descriptor: {} } }
    const { teamId } = world.holderContext.tenant
    const authority = { teamId, projectId: world.projectId, host: 'forge.example', repository: 'team/app', baseRef: 'origin/main' }
    const request = (requestKey: string) => ({ standaloneT3Authority: authority,
      args: { server: 't3-code', tool: 't3_thread_start', arguments: { project: 'local', message: 'Test', requestKey } } })
    const reserve = (id = first, owner = world.holderId, requestKey = id) =>
      db.$transaction(tx => reserveDevStart(tx, secret, binding, id, request(requestKey), now, owner))
    const keys = generateKeyPairSync('ed25519')
    await db.executor.update({ where: { id: executorId }, data: {
      machinePublicKey: keys.publicKey.export({ format: 'der', type: 'spki' }).toString('base64url'), activeConnectionEpoch: 1,
    } })
    const base = { os: 'windows' as const, processor: 'fixture', gpu: null, history: [], memoryUsedBytes: 8,
      memoryTotalBytes: 100, diskUsedBytes: null, diskTotalBytes: null, uptimeSeconds: 45,
      processes: [], subscriptions: [] }
    const snapshot = (cpu: number, git: 'available' | 'missing', captured = now, activeT3Sessions = 0) =>
      db.executor.update({ where: { id: executorId }, data: { lastSeenAt: now, localMcpObservedAt: now,
        localMcp: [{ server: 't3-code', available: true, observedAt: now.toISOString(),
          serverVersion: STANDALONE_T3_BRIDGE_VERSION }],
        monitorCiphertext: encryptExecutorCommandJson(secret, { ...base, capturedAt: captured.toISOString(), cpu }),
        devMonitorCiphertext: encryptExecutorCommandJson(secret, { capturedAt: captured.toISOString(),
          activeT3Sessions, activeT3ThreadIds: activeT3Sessions ? ['local'] : [], toolchain: { git } }) } })
    assert.equal(await reserve(), 't3_capacity_unknown')
    await snapshot(7, 'available', new Date(+now - 31_000))
    assert.equal(await reserve(), 't3_capacity_unknown')
    await snapshot(94, 'available')
    assert.equal(await reserve(), 't3_machine_busy')
    await snapshot(8, 'available', now, 1)
    assert.equal(await reserve(), 'slots_full')
    await snapshot(8, 'available')
    assert.equal(await reserve(first, world.adminId), 'no_access')
    await db.executor.update({ where: { id: executorId }, data: { ownerPausedAt: now } })
    assert.equal(await reserve(), 'owner_paused')
    await db.executor.update({ where: { id: executorId }, data: { ownerPausedAt: null } })
    const replies = await Promise.all([reserve(), reserve(second)])
    assert.deepEqual(replies.map(String).sort(), ['null', 'slots_full'])
    const accepted = replies[0] === null ? first : second
    assert.equal(await reserve(accepted), null, 'the same command consumes only one slot')
    await db.$transaction(tx => reconcileDevStart(tx, executorId, accepted, { success: false, isError: true,
      content: [{ type: 'text', text: '{"code":"invalid_model_option","message":"Not advertised"}' }] }))
    assert.equal(await db.devSessionSlot.count({ where: { executorId } }), 0)
    assert.equal(await reserve(first), null)
    assert.equal(await reserve(second, world.holderId, first), null)
    assert.equal((await db.devSessionSlot.findUniqueOrThrow({ where: { commandId: second } })).sessionId, 't3-retry')
    assert.equal(await devRunningCount(db, executorId), 1)
    await db.$transaction(tx => reconcileDevStart(tx, executorId, second,
      { content: [{ type: 'text', text: '{"threadId":"local"}' }] }))
    const observed = { activeT3ThreadIds: ['local', 'distinct'], activeT3Sessions: 2,
      memoryFreeBytes: 92, toolchain: { git: 'available' as const } }
    assert.equal(await devRunningCount(db, executorId, undefined, undefined, observed), 2)
    await db.executor.update({ where: { id: executorId }, data: { monitorRequestedUntil: null } })
    const observedAt = now.toISOString()
    const payload = { executorId, connectionEpoch: '1', observedAt, monitor: { ...base, capturedAt: observedAt,
      cpu: 8, dev: { capturedAt: observedAt, toolchain: observed.toolchain,
        activeT3Sessions: observed.activeT3Sessions, activeT3ThreadIds: observed.activeT3ThreadIds } } }
    const beat = (report: { executorId: string; connectionEpoch: string; observedAt: string }) =>
      reportExecutorHeartbeat(db, { ...report, signature: sign(null, Buffer.from(
        canonicalExecutorPayload('nessie.executor.daemon.heartbeat.v1', report)), keys.privateKey).toString('base64url') },
      new Date(report.observedAt), secret)
    await beat(payload)
    assert.equal(await db.devSessionSlot.count({ where: { executorId } }), 0, 'signed identity retires the slot without a lease')
    const anotherHost = await db.executor.create({ data: { organizationId: world.organizationId,
      pairingOwnerUserId: world.holderId, pairingTeamId: teamId, scopeKind: 'private', status: 'online', label: 'Second' } })
    try {
      const otherBinding = { ...binding, executorId: anotherHost.id }
      const refusal = await db.$transaction(tx =>
        reserveDevStart(tx, secret, otherBinding, randomUUID(), request(first), now, world.holderId))
      assert.equal(refusal, 't3_launch_wrong_computer')
    } finally { await db.executor.delete({ where: { id: anotherHost.id } }) }
    assert.equal(await reserve(second), 't3_capacity_unknown', 'retirement does not make a previous sample current')
    await snapshot(8, 'available')
    assert.equal(await reserve(second), null)
    await db.$transaction(tx => reconcileDevStart(tx, executorId, second,
      { code: 'EXECUTOR_MCP_UNAVAILABLE', success: false, startPhase: 'refused_before_spawn' }))
    assert.equal(await db.devSessionSlot.count({ where: { executorId } }), 0,
      'a definite daemon refusal releases its slot')
    const undelivered = await nativeStart(world, launch, 'timeout-before-start')
    assert.equal(await reserve(undelivered), null)
    await db.executorCommand.update({ where: { id: undelivered }, data: { payloadExpiresAt: now } })
    await beat({ executorId, connectionEpoch: '1', observedAt: new Date(+now + 1).toISOString() })
    assert.equal((await db.executorCommand.findUniqueOrThrow({ where: { id: undelivered } })).state, 'unknown_outcome')
    assert.equal(await devRunningCount(db, executorId), 0)
    assert.equal(await db.devT3LaunchRoute.count({ where: { commandId: undelivered } }), 0)
    const started = await nativeStart(world, launch, 'timeout-after-start')
    assert.equal(await reserve(started), null)
    await db.executorCommand.update({ where: { id: started },
      data: { state: 'started', startedAt: now, payloadExpiresAt: now } })
    await beat({ executorId, connectionEpoch: '1', observedAt: new Date(+now + 2).toISOString() })
    await markExecutorCommandUnknownOutcome(db, started)
    assert.equal(await devRunningCount(db, executorId), 1, 'a possibly launched command still consumes a slot')
  } finally { await world.cleanup(); await db.$disconnect() }
})

dbTest('server poll authorizes a selected-team T3 launch and uses reconcile-only for a lost receipt', async () => {
  const db = leaseTestPrisma()
  const world = await seedLeaseWorld(db, { scope: 'private', pairingOwner: 'holder', codingSessions: true })
  const { agentId, channelId, executorId, holderId, organizationId, projectId } = world
  const teamId = world.holderContext.tenant.teamId!
  const now = new Date()
  const capturedAt = now.toISOString()
  try {
    await db.teamMember.create({ data: { teamId, userId: holderId } })
    await db.project.update({ where: { id: projectId }, data: { teamId } })
    await db.projectMember.create({ data: { projectId, userId: holderId, role: 'owner' } })
    await db.channelMember.create({ data: { channelId, userId: holderId } })
    await db.agent.update({ where: { id: agentId }, data: { teamId } })
    const callbackId = randomUUID(), generation = randomUUID()
    const repository = { host: 'forge.example', repository: 'team/app' }
    const task = await db.task.create({ data: { organizationId, projectId, title: 'Repository fixture' } })
    await db.agentTrigger.create({ data: { agentId, enabled: true, status: 'active', type: 'webhook',
      scopeProjectId: projectId, targetChannelId: channelId, config: { repositorySource: {
        ...repository, base: 'main', head: '0'.repeat(40), actor: 'tester', provider: 'forgejo', repositoryId: '1',
        projectId, teamId, pr: 1, ticketId: task.id, readable: ['checks'], generation, callbackId,
        subscribed: ['checks'], observed: [], testing: false, proof: 'confirmed', hookId: '1',
        proofCallbackId: callbackId, proofGeneration: generation, proofHookId: '1',
      } } } })
    await db.executor.update({ where: { id: executorId }, data: { localMcpObservedAt: now,
      localMcp: [{ server: 't3-code', available: true, observedAt: capturedAt, serverVersion: '1.0.0' }],
      monitorObservedAt: now, monitorCiphertext: encryptExecutorCommandJson(secret, {
        capturedAt, os: 'windows', processor: 'fixture', cpu: 4, gpu: null, history: [], memoryUsedBytes: 8,
        memoryTotalBytes: 100, diskUsedBytes: null, diskTotalBytes: null, uptimeSeconds: 45,
        processes: [], subscriptions: [],
      }), devMonitorCiphertext: encryptExecutorCommandJson(secret, { capturedAt, activeT3Sessions: 0,
        activeT3ThreadIds: [], toolchain: { git: 'available' } }) } })
    const launch = await launchLocalApps(world)
    await db.run.update({ where: { id: launch.run.id }, data: { status: 'running', principalUserId: holderId } })
    const request = { projectId, project: 'local', requestKey: randomUUID(), message: 'Run the checks.' }
    const poll = (commandId: string) => db.$transaction(tx => pollExecutorCommandInTransaction(tx, secret, executorId,
      new Date(), { actorContext: world.holderContext, commandId }))
    const unapproved = await nativeStart(world, launch, 'wrong-repository', { ...request, repository: 'other/app' })
    assert.equal(await poll(unapproved), null)
    assert.equal((await readExecutorCommandResult(db, secret, unapproved, world.holderContext))?.code,
      't3_project_access_required')
    const legacy = await nativeStart(world, launch, 'old-computer', request)
    assert.equal(await poll(legacy), null)
    assert.equal((await readExecutorCommandResult(db, secret, legacy, world.holderContext))?.code,
      't3_bridge_upgrade_required')
    await db.executor.update({ where: { id: executorId }, data: { localMcp: [{ server: 't3-code', available: true,
      observedAt: capturedAt, serverVersion: STANDALONE_T3_BRIDGE_VERSION }] } })
    const first = await nativeStart(world, launch, 'approved', request)
    const authority = { teamId, projectId, ...repository, baseRef: 'origin/main' }
    assert.deepEqual((await poll(first))?.payload.standaloneT3Authority, authority)
    const retry = await nativeStart(world, launch, 'retry', request)
    assert.deepEqual((await poll(retry))?.payload.standaloneT3Authority, { ...authority, reconcileOnly: true })
    assert.equal(await devRunningCount(db, executorId), 1)
  } finally {
    await db.project.updateMany({ where: { id: projectId }, data: { teamId: null } })
    await world.cleanup()
    await db.$disconnect()
  }
})
