import assert from 'node:assert/strict'
import { generateKeyPairSync, randomUUID, sign } from 'node:crypto'
import test from 'node:test'
import { DEV_T3_CATALOG_ID, ExecutorDaemonHeartbeatRequestSchema, ExecutorDaemonHeartbeatResponseSchema,
  canonicalExecutorPayload, type T3RunUsage } from '@nessie/schemas'
import { readDevTicketUsage, trackDevUsageThread } from '../src/dev-ticket-usage.js'
import { reportExecutorHeartbeat } from '../src/executor-daemon.js'
import { decryptExecutorCommandJson } from '../src/executor-command-codec.js'
import { leaseTestPrisma, seedLeaseWorld } from './lease-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip
const run = (runId: string, ordinal: number, extra: Partial<T3RunUsage> = {}): T3RunUsage => ({
  runId, ordinal, status: 'completed', attempts: 1, startedAt: '2026-12-20T10:00:00.000Z',
  completedAt: '2026-12-20T10:05:00.000Z', models: ['model-a'], effort: 'high', coverage: 'complete',
  inputTokens: 1000, cacheReadTokens: 800, cacheWriteTokens: 50, outputTokens: 40, otherInputTokens: null,
  otherOutputTokens: null, ...extra,
})

const seed = async (scope: 'private' | 'organization' = 'private') => {
  const db = leaseTestPrisma()
  const world = await seedLeaseWorld(db, { scope })
  const { executorId, organizationId, projectId, adminId } = world
  const teamId = world.adminContext.tenant.teamId!
  const keys = generateKeyPairSync('ed25519')
  const host = `t3-${executorId}.t3coderelay.com`
  const now = new Date()
  await db.executor.update({ where: { id: executorId }, data: { activeConnectionEpoch: 1n, t3ConnectHost: host,
    t3ConnectObservedAt: now, lastSeenAt: now,
    machinePublicKey: keys.publicKey.export({ type: 'spki', format: 'der' }).toString('base64url') } })
  await db.mcpCatalogEntry.createMany({ skipDuplicates: true, data: { id: DEV_T3_CATALOG_ID, name: 'nessie-t3-code',
    label: 'T3 Code', description: 'Fixture', protocol: 'http', authMethod: 'oauth2', createdBy: adminId,
    defaultTransportConfig: {} } })
  const instance = await db.mcpServerInstance.create({ data: { organizationId, catalogEntryId: DEV_T3_CATALOG_ID,
    scopeType: 'user', scopeId: adminId, installedBy: adminId, accountLabel: randomUUID(), lifecycleState: 'active',
    transportConfig: { transport: 'http', url: `https://${host}/mcp` } } })
  const physical = randomUUID()
  const environment = await db.devEnvironment.create({ data: { organizationId, teamId, instanceId: instance.id,
    machineId: executorId, remoteEnvironmentId: physical } })
  const task = await db.task.create({ data: { organizationId, projectId, title: 'Count tokens' } })
  const link = (threadId: string, environmentId = environment.id) => db.devThreadLink.create({ data: { organizationId,
    teamId, environmentId, taskId: task.id, projectId, remoteProjectId: 'p', threadId, role: 'implementer',
    requestKey: randomUUID(), requestDigest: 'x', credentialDigest: 'x', title: 'Work', agentId: world.agentId,
    runId: randomUUID() } })
  const beat = async (at: Date, extra: Record<string, unknown> = {}) => {
    const payload = { executorId, connectionEpoch: '1', observedAt: at.toISOString(), t3ConnectHost: host, ...extra }
    const signature = sign(null, Buffer.from(canonicalExecutorPayload('nessie.executor.daemon.heartbeat.v1', payload)),
      keys.privateKey).toString('base64url')
    const body = ExecutorDaemonHeartbeatRequestSchema.parse({ ...payload, signature })
    return ExecutorDaemonHeartbeatResponseSchema.parse(await reportExecutorHeartbeat(db, body as never, at,
      'fixture', undefined, async () => assert.fail('Usage alone must never produce a writer grant lookup')))
  }
  const ticket = { organizationId, teamId, projectId, taskId: task.id }
  return { db, world, beat, link, environment, physical, ticket, now,
    report: (threadId: string, runs: T3RunUsage[], environmentId = physical) =>
      ({ t3ThreadUsage: { environmentId, threads: [{ threadId, runs }] } }),
    cleanup: async () => {
      await db.task.deleteMany({ where: { projectId } })
      await db.devEnvironment.deleteMany({ where: { organizationId } })
      await db.mcpServerInstance.deleteMany({ where: { id: instance.id } })
      await db.devThreadLink.deleteMany({ where: { organizationId } })
      await world.cleanup()
      await db.$disconnect()
    } }
}
const after = (at: Date, seconds: number) => new Date(+at + seconds * 1000)

dbTest('signed placement samples need a private active Computer and survive strict response parsing', async () => {
  for (const scope of ['private', 'organization'] as const) {
    const f = await seed(scope)
    try {
      const where = { id: f.world.executorId }
      await f.db.executor.update({ where, data: { monitorRequestedUntil: after(f.now, 30) } })
      const send = async (seconds: number, extra = {}) => {
        const at = after(f.now, seconds)
        const capturedAt = at.toISOString()
        const t3Allowances = [{ providerKey: '7'.repeat(64), comparableGroup: 0, checkedAt: capturedAt,
          expiresAt: after(at, 60).toISOString(), remainingPercent: 72 }]
        const reply = await f.beat(at, { monitorVersion: 1, ...extra, monitor: {
          capturedAt, os: 'windows', processor: 'Test CPU', cpu: 23, gpu: null, history: [], processes: [],
          memoryUsedBytes: 100, memoryTotalBytes: 1000, diskUsedBytes: null, diskTotalBytes: null, uptimeSeconds: 42,
          subscriptions: [], dev: { capturedAt, activeT3Sessions: 0, toolchain: {}, t3Allowances },
        } })
        const data = await f.db.executor.findUniqueOrThrow({ where, select: { devMonitorCiphertext: true } })
        const decoded = decryptExecutorCommandJson('fixture', data.devMonitorCiphertext!) as Record<string, unknown>
        const enabled = seconds === 1 && scope === 'private'
        assert.equal(reply.devMonitorSupported, true)
        assert.equal(reply.t3AllowancesSupported, enabled ? true : undefined)
        assert.deepEqual(decoded.t3Allowances, enabled ? t3Allowances : undefined)
        assert.equal(decoded.activeT3Sessions, 0)
      }
      await send(1)
      await send(2, { t3SessionsServiceOnly: true })
      await f.db.executor.update({ where, data: { devPausedAt: f.now } })
      await send(3)
      await f.db.executor.update({ where, data: { devPausedAt: null } })
      await send(4, { ownerPaused: true })
      await f.db.executor.update({ where, data: { status: 'draining', ownerPausedAt: null } })
      await send(5)
    } finally { await f.cleanup() }
  }
})

dbTest('a run counts once however often and however concurrently it is reported', async () => {
  const f = await seed()
  try {
    const link = await f.link('writer')
    await trackDevUsageThread(f.db, { ...f.ticket, environmentId: f.environment.id, threadId: 'reviewer', role: 'reviewer' })
    await trackDevUsageThread(f.db, { ...f.ticket, environmentId: f.environment.id, threadId: 'reviewer', role: 'reviewer' })
    const asked = await f.beat(f.now)
    assert.equal(asked.t3ThreadUsageRequest?.environmentId, f.physical)
    assert.deepEqual([...asked.t3ThreadUsageRequest!.threadIds].sort(), ['reviewer', 'writer'])
    assert.equal((await f.beat(after(f.now, 1))).t3ThreadUsageRequest, undefined, 'one request per interval')

    const runs = [run('r3', 3), run('r4', 4, { status: 'failed', attempts: 3, otherInputTokens: 100, otherOutputTokens: 10 })]
    await Promise.all([2, 2, 3, 4].map(second => f.beat(after(f.now, second), f.report('writer', runs))))
    await f.beat(after(f.now, 5), f.report('reviewer', [run('v1', 1, { models: ['model-b'], effort: null, inputTokens: 5,
      cacheReadTokens: 0, cacheWriteTokens: null, outputTokens: 0 })]))
    const usage = await readDevTicketUsage(f.db, f.ticket)
    assert.deepEqual(usage, { missingRuns: 2, agentRows: [], rows: [
      { role: 'implementer', provider: null, models: ['model-a'], effort: 'high', runs: 2, failedRuns: 1, restarts: 2,
        incompleteRuns: 0, inputTokens: 2100, cacheReadTokens: 1600, cacheWriteTokens: 100, outputTokens: 90,
        subagentInputTokens: 100, subagentOutputTokens: 10 },
      { role: 'reviewer', provider: null, models: ['model-b'], effort: null, runs: 1, failedRuns: 0, restarts: 0,
        incompleteRuns: 0, inputTokens: 5, cacheReadTokens: 0, cacheWriteTokens: null, outputTokens: 0,
        subagentInputTokens: null, subagentOutputTokens: null },
    ] })
    const kept = await f.db.devThreadLink.findUniqueOrThrow({ where: { id: link.id } })
    assert.equal(+kept.updatedAt, +link.updatedAt, 'counting does not make a session look active')
  } finally { await f.cleanup() }
})

dbTest('missing usage stays unknown and a thinner read never replaces a complete one', async () => {
  const f = await seed()
  try {
    await f.link('writer')
    await f.beat(f.now)
    const none = { inputTokens: null, cacheReadTokens: null, cacheWriteTokens: null, outputTokens: null }
    await f.beat(after(f.now, 1), f.report('writer', [
      run('r1', 1), run('r2', 2, { coverage: 'unavailable', models: ['silent'], ...none }),
      run('r3', 3, { coverage: 'not_started', models: [], status: 'cancelled', ...none }),
      run('r4', 4, { coverage: 'partial', attempts: 2, outputTokens: 7 }),
    ]))
    await f.beat(after(f.now, 2), f.report('writer', [
      run('r1', 1, { coverage: 'unavailable', ...none }),
      run('r4', 4, { attempts: 0, coverage: 'unavailable', ...none }),
    ]))
    await f.beat(after(f.now, 3), f.report('writer', [run('r4', 4, { coverage: 'partial', outputTokens: 1 })]))
    const partial = await f.db.devRunUsage.findFirstOrThrow({ where: { taskId: f.ticket.taskId, runId: 'r4' } })
    assert.deepEqual([partial.coverage, partial.attempts, partial.outputTokens], ['partial', 2, 7n],
      'a report omitting attempts cannot erase partial counters or advance their observation time')
    await f.beat(after(f.now, 1.5), f.report('writer', [run('r4', 4, { inputTokens: 1 })]))
    const usage = await readDevTicketUsage(f.db, f.ticket)
    assert.equal(usage.missingRuns, 0)
    const [known, silent] = usage.rows
    assert.equal(known?.runs, 2)
    assert.equal(known?.incompleteRuns, 0, 'the later complete reading of r4 replaced the partial one')
    assert.equal(known?.inputTokens, 1001)
    assert.equal(silent?.incompleteRuns, 1)
    assert.equal(silent?.inputTokens, null)
    assert.equal(silent?.outputTokens, null)
  } finally { await f.cleanup() }
})

dbTest('a computer can only report the ticket threads that run on it', async () => {
  const f = await seed()
  try {
    await f.link('writer')
    const elsewhere = await f.db.devEnvironment.create({ data: { organizationId: f.ticket.organizationId,
      teamId: f.ticket.teamId, remoteEnvironmentId: randomUUID() } })
    await f.link('foreign', elsewhere.id)
    assert.deepEqual((await f.beat(f.now)).t3ThreadUsageRequest?.threadIds, ['writer'])
    await f.beat(after(f.now, 1), f.report('foreign', [run('x1', 1)]))
    await f.beat(after(f.now, 2), f.report('unlinked', [run('x2', 1)]))
    await f.beat(after(f.now, 3), f.report('writer', [run('x3', 1)], randomUUID()))
    await f.beat(after(f.now, 4), f.report('writer', [run('x4', 1)], elsewhere.remoteEnvironmentId!))
    assert.equal(await f.db.devRunUsage.count({ where: { taskId: f.ticket.taskId } }), 0)
    await f.beat(after(f.now, 5), { ownerPaused: true, ...f.report('writer', [run('x5', 1)]) })
    assert.equal(await f.db.devRunUsage.count({ where: { taskId: f.ticket.taskId } }), 0, 'a paused computer is not counted')
    // The first heartbeat after a pause names the T3 address again; reports count from the next one.
    await f.beat(after(f.now, 6))
    await f.beat(after(f.now, 7), f.report('writer', [run('ok', 1)]))
    assert.equal((await readDevTicketUsage(f.db, f.ticket)).rows.length, 1)
    for (const other of [{ teamId: randomUUID() }, { projectId: randomUUID() }]) {
      assert.deepEqual(await readDevTicketUsage(f.db, { ...f.ticket, ...other }),
        { rows: [], agentRows: [], missingRuns: 0 })
    }
  } finally { await f.cleanup() }
})

const createPeer = (f: Awaited<ReturnType<typeof seed>>) => f.db.mcpServerInstance.create({ data: {
  organizationId: f.ticket.organizationId, catalogEntryId: DEV_T3_CATALOG_ID, scopeType: 'user',
  scopeId: f.world.adminId, installedBy: f.world.adminId, accountLabel: randomUUID(), lifecycleState: 'active',
  transportConfig: { transport: 'http', url: `https://peer-${randomUUID()}.t3coderelay.com/mcp` },
} })

dbTest('an unverified backlog cannot hide an older due session on the verified registration', async () => {
  const f = await seed()
  let peerInstanceId: string | undefined
  try {
    peerInstanceId = (await createPeer(f)).id
    const stale = await f.db.devEnvironment.create({ data: {
      organizationId: f.ticket.organizationId, teamId: f.ticket.teamId, instanceId: peerInstanceId,
      machineId: f.world.executorId, remoteEnvironmentId: randomUUID(),
    } })
    await f.db.devUsageThread.createMany({ data: Array.from({ length: 41 }, (_, i) => ({
      ...f.ticket, environmentId: stale.id, threadId: 'unverified-' + i, role: 'helper',
    })) })
    await f.db.devUsageThread.create({ data: {
      ...f.ticket, environmentId: f.environment.id, threadId: 'due', role: 'implementer',
      requestedAt: after(f.now, -86_401),
    } })
    const asked = await f.beat(f.now)
    assert.deepEqual(asked.t3ThreadUsageRequest, { environmentId: f.physical, threadIds: ['due'] })
    assert.equal(await f.db.devUsageThread.count({ where: {
      environmentId: stale.id, requestedAt: { not: null },
    } }), 0)
  } finally {
    if (peerInstanceId) await f.db.mcpServerInstance.deleteMany({ where: { id: peerInstanceId } })
    await f.cleanup()
  }
})

dbTest('a busy Computer keeps later usage reads due until the last batch answers or expires', async () => {
  const f = await seed()
  try {
    const add = (threadId: string) => trackDevUsageThread(f.db, {
      ...f.ticket, environmentId: f.environment.id, threadId, role: 'helper',
    })
    await add('first')
    await add('unreadable')
    assert.deepEqual((await f.beat(f.now)).t3ThreadUsageRequest?.threadIds.slice().sort(), ['first', 'unreadable'])
    await add('second')
    assert.equal((await f.beat(after(f.now, 10))).t3ThreadUsageRequest, undefined)
    const pending = await f.db.devUsageThread.findFirstOrThrow({ where: { taskId: f.ticket.taskId, threadId: 'second' } })
    assert.equal(pending.requestedAt, null)
    // The Computer reports the readable subset together. Its clock is behind the server.
    const partial = await f.beat(after(f.now, 20), {
      ...f.report('first', [run('r1', 1)]), observedAt: after(f.now, -1).toISOString(),
    })
    assert.deepEqual(partial.t3ThreadUsageRequest?.threadIds, ['second'])
    await add('third')
    const unknown = await f.beat(after(f.now, 23), f.report('unrequested', []))
    assert.equal(unknown.t3ThreadUsageRequest, undefined)
    const replay = await f.beat(after(f.now, 25), f.report('first', [run('r1', 1)]))
    assert.deepEqual(replay.t3ThreadUsageRequest?.threadIds, ['second'], 'recover a lost response')
    for (const second of [75, 125, 175, 225, 264]) {
      assert.equal((await f.beat(after(f.now, second))).t3ThreadUsageRequest, undefined)
    }
    assert.deepEqual((await f.beat(after(f.now, 265))).t3ThreadUsageRequest?.threadIds, ['third'])
    // The second read was still in flight when the server offered the third.
    const late = await f.beat(after(f.now, 270), f.report('second', [run('r2', 2)]))
    assert.deepEqual(late.t3ThreadUsageRequest?.threadIds, ['third'])
    const ack = await f.beat(after(f.now, 275), f.report('third', [run('r3', 3)]))
    assert.equal(ack.t3ThreadUsageRequest, undefined)
    const retry = await f.beat(after(f.now, 321))
    assert.deepEqual(retry.t3ThreadUsageRequest?.threadIds.slice().sort(), ['first', 'unreadable'])
  } finally { await f.cleanup() }
})

dbTest('a slow reply cannot acknowledge a fresh request in the same heartbeat', async () => {
  const f = await seed()
  try {
    await f.link('writer')
    assert.deepEqual((await f.beat(f.now)).t3ThreadUsageRequest?.threadIds, ['writer'])
    const reply = f.report('writer', [run('r1', 1)])
    // Keep the endpoint live while its serial usage reader is busy.
    for (let second = 50; second <= 300; second += 50) {
      assert.equal((await f.beat(after(f.now, second))).t3ThreadUsageRequest, undefined)
    }
    const again = await f.beat(after(f.now, 301), reply)
    assert.deepEqual(again.t3ThreadUsageRequest?.threadIds, ['writer'])
    await trackDevUsageThread(f.db, { ...f.ticket, environmentId: f.environment.id, threadId: 'new', role: 'helper' })
    assert.equal((await f.beat(after(f.now, 302))).t3ThreadUsageRequest, undefined)
    assert.deepEqual((await f.beat(after(f.now, 303), reply)).t3ThreadUsageRequest?.threadIds, ['new'])
  } finally { await f.cleanup() }
})

dbTest('an active thread is read every five minutes and a quiet one once a day', async () => {
  const f = await seed()
  try {
    await f.link('writer')
    await f.beat(f.now)
    const at = async (requested: number, changed: number) => {
      await f.db.devUsageThread.updateMany({ where: { taskId: f.ticket.taskId },
        data: { requestedAt: after(f.now, -requested), changedAt: after(f.now, -changed) } })
      await f.db.$executeRaw`UPDATE dev_thread_links SET updated_at = ${after(f.now, -changed)}
        WHERE task_id = ${f.ticket.taskId}::uuid`
      return Boolean((await f.beat(after(f.now, 1))).t3ThreadUsageRequest)
    }
    assert.equal(await at(200, 0), false)
    assert.equal(await at(400, 0), true)
    assert.equal(await at(400, 100_000), false)
    assert.equal(await at(90_000, 100_000), true)
  } finally { await f.cleanup() }
})

dbTest('tracks provider driver, discovers same-team delegated child threads, and separates billed Nessie agent usage', async () => {
  const f = await seed()
  let peerInstanceId: string | null = null
  let otherTeamId: string | null = null
  try {
    await f.link('writer')
    const peerEnvRemote = randomUUID()
    const peerInstance = await createPeer(f)
    peerInstanceId = peerInstance.id
    const otherTeam = await f.db.team.create({ data: {
      projectId: f.ticket.projectId, name: `other-${randomUUID().slice(0, 8)}`,
    } })
    otherTeamId = otherTeam.id
    // Unpolled env with the same remoteEnvironmentId must be skipped in favour of the polled one.
    await f.db.devEnvironment.create({ data: {
      organizationId: f.ticket.organizationId, teamId: f.ticket.teamId, remoteEnvironmentId: peerEnvRemote,
    } })
    const peerEnv = await f.db.devEnvironment.create({ data: {
      organizationId: f.ticket.organizationId, teamId: f.ticket.teamId, remoteEnvironmentId: peerEnvRemote,
      instanceId: peerInstance.id, machineId: f.world.executorId,
    } })
    const otherTeamEnvRemote = randomUUID()
    await f.db.devEnvironment.create({ data: {
      organizationId: f.ticket.organizationId, teamId: otherTeam.id, remoteEnvironmentId: otherTeamEnvRemote,
      instanceId: peerInstance.id, machineId: f.world.executorId,
    } })
    await f.beat(f.now)
    // Writer reports runs with provider driver + local, same-team remote, and cross-team remote children.
    const reportReply = await f.beat(after(f.now, 1), {
      t3ThreadUsage: {
        environmentId: f.physical,
        threads: [{
          threadId: 'writer',
          runs: [run('p1', 1, { provider: 'codex', models: ['gpt-6.3-astra'] })],
          childThreads: [
            { threadId: 'sub-local' },
            { threadId: 'sub-peer', environmentId: peerEnvRemote },
            { threadId: 'sub-other-team', environmentId: otherTeamEnvRemote },
          ],
        }],
      },
    })
    const tracked = await f.db.devUsageThread.findMany({
      where: { taskId: f.ticket.taskId },
      select: { environmentId: true, threadId: true, role: true },
      orderBy: { threadId: 'asc' },
    })
    assert.deepEqual(tracked, [
      { environmentId: f.environment.id, threadId: 'sub-local', role: 'helper' },
      { environmentId: peerEnv.id, threadId: 'sub-peer', role: 'helper' },
      { environmentId: f.environment.id, threadId: 'writer', role: 'implementer' },
    ])
    // Same heartbeat requests the discovered local child thread immediately; next beat respects the 5m interval.
    assert.deepEqual(reportReply.t3ThreadUsageRequest?.threadIds, ['sub-local'])
    const quietAsk = await f.beat(after(f.now, 2))
    assert.equal(quietAsk.t3ThreadUsageRequest, undefined)
    await f.beat(after(f.now, 3), f.report('sub-local', [
      run('c1', 1, { provider: 'antigravity', models: ['gemini-neon'], effort: 'medium',
        inputTokens: 500, cacheReadTokens: 300, cacheWriteTokens: 0, outputTokens: 25 }),
    ]))
    // Seed Nessie agent token_ledger_events: direct work thread + cold miss + delegated specialist + task-scoped event.
    const channelSlug = `ch-${randomUUID().slice(0, 8)}`
    const channel = await f.db.channel.create({ data: {
      organizationId: f.ticket.organizationId, teamId: f.ticket.teamId, projectId: f.ticket.projectId,
      label: channelSlug, slug: channelSlug,
    } })
    const workThread = await f.db.thread.create({ data: { channelId: channel.id } })
    const specialistThread = await f.db.thread.create({ data: { channelId: channel.id } })
    const work = await f.db.agentTicketWork.create({ data: {
      organizationId: f.ticket.organizationId, projectId: f.ticket.projectId, taskId: f.ticket.taskId,
      agentId: f.world.agentId, threadId: workThread.id, status: 'active',
    } })
    const rootRun = await f.db.run.create({ data: {
      agentId: f.world.agentId, threadId: workThread.id, ticketWorkId: work.id, status: 'completed',
    } })
    const specialistRun = await f.db.run.create({ data: {
      agentId: f.world.agentId, threadId: specialistThread.id, delegationRootRunId: rootRun.id, status: 'completed',
    } })
    await f.db.tokenLedgerEvent.createMany({ data: [
      {
        occurredAt: f.now, organizationId: f.ticket.organizationId, teamId: f.ticket.teamId,
        projectId: f.ticket.projectId, threadId: workThread.id, runId: rootRun.id, actorId: f.world.agentId,
        requestId: randomUUID(), provider: 'anthropic', model: 'claude-sonnet-4-5', operationType: 'chat',
        billingSource: 'ledger', inputTokens: 1200, cacheReadTokens: 900, cacheWriteTokens: 100, outputTokens: 80,
      },
      // Cold first call with omitted (null) cache counts must not erase the group's reported 900 cache reads.
      {
        occurredAt: f.now, organizationId: f.ticket.organizationId, teamId: f.ticket.teamId,
        projectId: f.ticket.projectId, threadId: workThread.id, runId: rootRun.id, actorId: f.world.agentId,
        requestId: randomUUID(), provider: 'anthropic', model: 'claude-sonnet-4-5', operationType: 'chat',
        billingSource: 'ledger', inputTokens: 300, outputTokens: 20,
      },
      {
        occurredAt: f.now, organizationId: f.ticket.organizationId, teamId: f.ticket.teamId,
        projectId: f.ticket.projectId, threadId: specialistThread.id, runId: specialistRun.id,
        actorId: f.world.agentId, requestId: randomUUID(), provider: 'google', model: 'gemini-2.5-pro',
        operationType: 'chat', billingSource: 'ledger', inputTokens: 500, cacheReadTokens: 100,
        cacheWriteTokens: 0, outputTokens: 50,
      },
      {
        occurredAt: f.now, organizationId: f.ticket.organizationId, teamId: f.ticket.teamId,
        projectId: f.ticket.projectId, threadId: workThread.id, actorId: f.world.agentId,
        requestId: randomUUID(), provider: 'openai-compatible', model: 'cli:codex', operationType: 'chat',
        billingSource: 'local_device', inputTokens: 3000, outputTokens: 150,
      },
      {
        occurredAt: f.now, organizationId: f.ticket.organizationId, teamId: f.ticket.teamId,
        projectId: f.ticket.projectId, taskId: f.ticket.taskId, actorId: f.world.agentId,
        requestId: randomUUID(), provider: 'openai', model: 'gpt-5', operationType: 'chat',
        billingSource: 'personal_subscription', inputTokens: 400, cachedInputTokens: 200, outputTokens: 40,
      },
    ] })
    const usage = await readDevTicketUsage(f.db, f.ticket)
    assert.deepEqual(usage.rows.map(r => [r.role, r.provider, r.models, r.inputTokens]), [
      ['implementer', 'codex', ['gpt-6.3-astra'], 1000],
      ['helper', 'antigravity', ['gemini-neon'], 500],
    ])
    assert.deepEqual(usage.agentRows, [
      { billing: 'billed', provider: 'anthropic', model: 'claude-sonnet-4-5', calls: 2,
        inputTokens: 2500, cacheReadTokens: 900, cacheWriteTokens: 100, outputTokens: 100 },
      { billing: 'billed', provider: 'google', model: 'gemini-2.5-pro', calls: 1,
        inputTokens: 600, cacheReadTokens: 100, cacheWriteTokens: 0, outputTokens: 50 },
      { billing: 'local', provider: 'openai-compatible', model: 'cli:codex', calls: 1,
        inputTokens: 3000, cacheReadTokens: null, cacheWriteTokens: null, outputTokens: 150 },
      { billing: 'subscription', provider: 'openai', model: 'gpt-5', calls: 1,
        inputTokens: 600, cacheReadTokens: 200, cacheWriteTokens: null, outputTokens: 40 },
    ])
  } finally {
    await f.db.tokenLedgerEvent.deleteMany({ where: { organizationId: f.ticket.organizationId } })
    await f.db.agentTicketWork.deleteMany({ where: { organizationId: f.ticket.organizationId } })
    await f.db.devEnvironment.deleteMany({ where: { organizationId: f.ticket.organizationId } })
    if (peerInstanceId) await f.db.mcpServerInstance.deleteMany({ where: { id: peerInstanceId } })
    if (otherTeamId) await f.db.team.deleteMany({ where: { id: otherTeamId } })
    await f.cleanup()
  }
})

dbTest('signed ticket hints need a current registered writer even when usage is tracked', async () => {
  const f = await seed()
  try {
    const link = await f.link('usage-only')
    const extra = { t3TicketAttention: { environmentId: f.physical, threadIds: ['usage-only'] } }
    const reply = await f.beat(after(f.now, 1), extra)
    assert.equal(reply.t3TicketWatch, undefined)
    assert.equal((await f.beat(after(f.now, 2), { ...extra, ownerPaused: true })).t3TicketWatch, undefined)
    assert.deepEqual(await f.db.devThreadLink.findUnique({ where: { id: link.id } }), link)
  } finally { await f.cleanup() }
})
