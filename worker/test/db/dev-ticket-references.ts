import assert from 'node:assert/strict'
import { generateKeyPairSync, randomUUID, sign } from 'node:crypto'
import { it } from 'node:test'
import { localFixtureAdmission } from '../../test-harness/local-human-authority.js'
import { withPausedGoal } from './dev-ticket-move-guards.js'
import type { Prisma } from '@prisma/client'
import { advanceInterruptedWriterChecks } from '../../src/control/ticket-writer-recheck.js'
import { reconcileWithdrawnWriter } from '../../src/control/dev-ticket-reconcile.js'
import { ticketLaunchGrants } from '@nessie/mcp-manage'
import { canonicalExecutorPayload, ExecutorDaemonHeartbeatRequestSchema,
  ExecutorDaemonHeartbeatResponseSchema } from '@nessie/schemas'
import { exchangeTicketWatch, reportExecutorHeartbeat } from '@nessie/executor-manage'
import { claimDevThreadChecks } from '../../src/control/dev-thread-requests.js'
import { ensureTicketWorkCheckBack } from '@nessie/team-admin'
import { fireTicketWorkReminder } from '../../src/control/agent-reminder-fire.js'
import { backfillSessionHistory, rememberSessionMove } from '../../src/control/ticket-session-history.js'
import { checkTicketSession, rearmProgressingSession } from '../../src/control/ticket-session-check.js'
import { runDevThread } from '../../src/run/dev-thread-tools.js'
import { ticketReferences } from '../../src/run/dev-ticket-references.js'
import { checkProjectTicketStatus } from './dev-project-ticket-status.js'
import { coordinationFixture, type Parent } from './dev-ticket-coordination-fixture.js'
import type { TicketWorkSeed } from './ticket-work-fixture.js'

export function referenceTests(fixture: () => { ctx: Parent; seed: TicketWorkSeed }) {
  it('lets a project conversation distinguish ticket routes and skipped starts without session access',
    () => checkProjectTicketStatus(fixture().ctx))

  it('binds legacy moves, nested delegates and shared reviews without transferring control', async () => {
    const { ctx, seed } = fixture()
    const a = await coordinationFixture(ctx, seed, 'ordinary')
    const b = await coordinationFixture(ctx, seed, 'ordinary')
    const { prisma, sessionId } = a
    const original = await prisma.devThreadLink.findUniqueOrThrow({ where: { id: sessionId } })
    const env = async (id: string) => {
      const remoteEnvironmentId = randomUUID()
      await prisma.devEnvironment.update({ where: { id }, data: { remoteEnvironmentId } })
      return remoteEnvironmentId
    }
    const origin = { environmentId: await env(a.environmentId), threadId: original.threadId! }
    const remote = { environmentId: await env(b.environmentId), threadId: 'import:' + randomUUID() }
    const scope = { organizationId: seed.organizationId, teamId: seed.teamId, projectId: seed.projectId, boardId: seed.boardId }
    const writer = { ...origin, projectId: original.remoteProjectId, source: 'writer',
      taskId: a.task.id, writerId: sessionId, parent: null, pr: null, settled: false }
    const moved = { ...writer, ...remote, source: 'import', parent: origin }
    const child = { ...moved, source: 'child', parent: remote, threadId: randomUUID() }
    const old = { ...writer, source: 'historical', threadId: randomUUID(), writerId: null, settled: true, pr: 6 }
    const input = { ...scope, observations: [writer, moved, child, old, { ...old, taskId: b.task.id }] }
    const run = (apply: boolean) => backfillSessionHistory(prisma, input, apply)
    const count = () => prisma.devTicketSessionHistory.count({ where: { taskId: { in: [a.task.id, b.task.id] } } })
    await prisma.task.update({ where: { id: b.task.id }, data: { boardId: null } })
    await prisma.devEnvironment.update({ where: { id: b.environmentId },
      data: { remoteEnvironmentId: origin.environmentId } })
    const shared = await backfillSessionHistory(prisma, { ...scope, observations: [writer] }, false)
    assert.equal(shared.remaining, 1)
    await prisma.devEnvironment.update({ where: { id: b.environmentId },
      data: { remoteEnvironmentId: remote.environmentId } })
    assert.equal((await run(false)).remaining, 5)
    assert.equal(await count(), 0)
    for (const bad of [
      { ...input, teamId: randomUUID() }, { ...input, boardId: randomUUID() },
      { ...scope, observations: [writer, { ...moved, taskId: b.task.id }] },
      { ...scope, observations: [{ ...writer, threadId: remote.threadId }] },
      { ...scope, observations: [child, old] }, { ...scope, observations: [{ ...old, settled: false }] },
      { ...scope, observations: [writer, writer] },
      { ...scope, observations: [{ ...child, parent: remote }, { ...moved, source: 'child',
        parent: { ...remote, threadId: child.threadId } }] },
    ]) await assert.rejects(backfillSessionHistory(prisma, bad, true))
    assert.equal(await count(), 0)
    const prior = await backfillSessionHistory(prisma, { ...scope, observations: [writer, moved] }, true)
    assert.equal(prior.added, 2)
    assert.deepEqual(await run(true), { memberships: 5, tickets: 2, sessions: 4, existing: 2, added: 3, remaining: 0 })
    assert.equal((await run(true)).added, 0)
    await assert.rejects(backfillSessionHistory(prisma, { ...scope, observations: [{ ...old, pr: 5 }] }, true))
    assert.equal(await count(), 5)
    const data = await prisma.devTicketSessionHistory.findMany({ where: { taskId: a.task.id } })
    assert.equal(data.find(r => r.role === 'child')?.parentKey, data.find(r => r.role === 'import')?.sessionKey)
    assert.ok(!JSON.stringify(data).includes(remote.threadId))
    const listed = (await ticketReferences(b.ctx, { references: true })).sessions
    assert.ok(listed.every(row => row.ownerTicketId !== a.task.id))
    assert.deepEqual(await prisma.devThreadLink.findUnique({ where: { id: sessionId } }), original)
    // A historical link alone cannot claim to have been the live writer.
    const middle = { ...moved, source: 'writer', parent: null, pr: 12 }
    const replay = (observations: unknown[]) => backfillSessionHistory(prisma, { ...scope, observations }, false)
    await assert.rejects(replay([middle]))
    const address = { id: sessionId, taskId: a.task.id, ...scope }
    const last = { ...moved, parent: remote, threadId: randomUUID(), pr: 23 }
    await assert.rejects(replay([writer, moved, last]))
    await prisma.$transaction(async tx => {
      await rememberSessionMove(tx, address, original,
        { remoteEnvironmentId: remote.environmentId, projectId: moved.projectId, threadId: remote.threadId })
      await rememberSessionMove(tx, address, { environmentId: b.environmentId,
        remoteProjectId: moved.projectId, threadId: remote.threadId },
      { remoteEnvironmentId: remote.environmentId, projectId: last.projectId, threadId: last.threadId })
    })
    assert.equal((await replay([writer, moved, last])).existing, 3)
    assert.equal((await replay([middle, child, last])).remaining, 0)
    assert.equal((await replay([{ ...last, source: 'writer', parent: null, pr: null }])).existing, 1)
    assert.equal((await run(true)).added, 0)
    await assert.rejects(replay([writer, { ...last, parent: origin }]))
    await assert.rejects(replay([{ ...middle, writerId: b.sessionId }]))
  })

  it('shares status in both directions, keeping the exact writer under one assignment', async () => {
    const { ctx, seed } = fixture()
    const a = await coordinationFixture(ctx, seed, 'ordinary')
    const b = await coordinationFixture(ctx, seed, 'ordinary')
    const c = await coordinationFixture(ctx, seed, 'ordinary')
    const { prisma, sessionId } = a
    const change = (ticketId: string, action = 'reference') => runDevThread('dev_thread_organize',
      { sessionId, action, ticketId }, { ...a.ctx, resolvedBuiltinToolIds: new Set(['dev_thread_start']) },
      a.connect, a.routes)
    const list = (f: typeof a) => ticketReferences(f.ctx, { references: true })
    await change(b.task.id)
    await change(b.task.id)
    await change(c.task.id)
    const owner = (await list(a)).sessions.find(s => s.sessionId === sessionId)
    assert.ok(owner && !owner.statusOnly)
    assert.deepEqual(owner.referencedBy?.sort(), [b.task.id, c.task.id].sort())
    const other = await list(b)
    assert.equal(other.sessions.length, 2)
    const shared = other.sessions.find(s => s.statusOnly)
    assert.equal(shared?.ownerTicketId, a.task.id)
    assert.equal(shared?.sessionId, sessionId)
    assert.equal(shared?.referencedBy, undefined)
    assert.ok(!JSON.stringify(shared).includes(a.environmentId))
    await assert.rejects(runDevThread('dev_thread_read', { sessionId }, b.ctx, b.connect, b.routes), /access|Stale/)
    await assert.rejects(change(a.task.id), /access/)
    await assert.rejects(change(randomUUID()), /access/)
    await prisma.devThreadLink.update({ where: { id: sessionId }, data: { state: 'waiting' } })
    const check = () => checkTicketSession(prisma, { ...seed, taskId: b.task.id, workId: b.work.id })
    assert.match(await check(), /shared session/)
    const entry = await prisma.toolRegistryEntry.findFirstOrThrow({ where: {
      mcpInstanceId: (await prisma.devEnvironment.findUniqueOrThrow({ where: { id: a.environmentId } })).instanceId,
    } })
    await prisma.toolRegistryEntry.update({ where: { id: entry.id }, data: { enabled: false } })
    assert.doesNotMatch(await check(), /shared session/)
    assert.equal((await list(b)).sessions.length, 1)
    await prisma.toolRegistryEntry.update({ where: { id: entry.id }, data: { enabled: true } })
    await change(c.task.id, 'unreference')
    assert.equal((await list(c)).sessions.length, 1)
    await prisma.task.update({ where: { id: b.task.id }, data: { assignmentRevision: { increment: 1 } } })
    assert.doesNotMatch(await check(), /shared session/)
    assert.deepEqual((await list(a)).sessions.find(row => row.sessionId === sessionId)?.referencedBy, [])
    assert.equal(a.classificationInputs.length + b.classificationInputs.length + c.classificationInputs.length, 0)
  })

  it('delivers a parent approval before classifying a question while a follow-up is queued', async () => {
    const { ctx, seed } = fixture()
    const f = await coordinationFixture(ctx, seed, 'ordinary')
    const original = f.remote.latest
    const before = await f.wakes()
    f.remote.queued = randomUUID()
    f.remote.protectedItem = randomUUID()
    f.remote.protectedType = 'approval_request'
    f.remote.question = 'Smím použít existující testovací data?'
    let delivered = false
    f.remote.beforeClassification = async () => {
      const approval = (await f.query()).find(row => row.verdict === 'approval')
      delivered = !!approval?.approvalId && !!await f.prisma.userAlert.count({ where: {
        approvalRequestId: approval.approvalId, userId: seed.editorId, messageId: { not: null },
      } })
    }
    await f.check()
    await f.check()
    assert.ok(delivered)
    assert.equal(await f.wakes(), before + 1)
    assert.equal(f.classificationInputs.length, 1)
    assert.ok(!JSON.stringify(f.classificationInputs).includes('protected prompt text'))
    const item = (await f.query()).find(row => row.verdict === 'engineering')
    assert.ok(item && item.runId === original && item.status === 'open')
    await f.tool({ action: 'question', itemId: item.id })
    await f.tool({ action: 'decide', itemId: item.id, answers: { q: 'Ano.' } })
    await f.check()
    assert.equal(f.sentAnswers.size, 1)
    assert.equal((await f.query()).filter(row => row.verdict === 'approval').length, 1)
    assert.equal(f.remote.latest, original)
  })

  it('advances one hourly check after a changed pickup grant interrupts the current writer', async () => {
    const { ctx, seed } = fixture()
    const f = await coordinationFixture(ctx, seed, 'ordinary')
    const { prisma, sessionId, work, task } = f
    await prisma.task.update({ where: { id: task.id }, data: {
      status: 'in_progress', assigneeAgentId: seed.agentId, assigneeUserId: null,
    } })
    await prisma.run.update({ where: { id: f.ctx.run.id }, data: { status: 'completed', finishedAt: new Date() } })
    assert.ok(await ensureTicketWorkCheckBack(prisma, { workId: work.id, runId: null }))
    const pending = () => prisma.agentReminder.findFirstOrThrow({ where: { workId: work.id, status: 'pending' } })
    const before = await pending()
    const where = { id: seed.triggerId }
    const trigger = await prisma.agentTrigger.findUniqueOrThrow({ where })
    const config = trigger.config as Prisma.InputJsonObject
    try {
      await prisma.agentTrigger.update({ where, data: { config: { ...config, onAssignment: !config.onAssignment } } })
      const now = new Date(+before.createdAt + 60_000)
      const check = () => advanceInterruptedWriterChecks(prisma, now)
      await check()
      assert.deepEqual(await pending(), before, 'do not wake while the session is still running')
      await reconcileWithdrawnWriter(prisma, sessionId, ctx.mcpSecrets!.resolver, f.connect, f.routes)
      assert.ok(f.remote.archived)
      // Another ticket fires the same rule before the next sweep. Its timestamp is not the edit.
      await prisma.agentTrigger.update({ where, data: { lastFiredAt: now, updatedAt: now } })
      const retired = await prisma.devTicketWriter.findUniqueOrThrow({ where: { id: sessionId } })
      const intent = retired.intent as Prisma.InputJsonObject
      assert.equal(intent.pickupChange, sessionId)
      await prisma.devTicketWriter.update({ where: { id: sessionId }, data: {
        intent: { ...intent, pickupChange: null },
      } })
      await check()
      assert.deepEqual(await pending(), before, 'an ordinary archive is not proof of a changed rule')
      await prisma.devTicketWriter.update({ where: { id: sessionId }, data: { intent } })
      const update = (automaticCheck: boolean) => prisma.agentReminder.update({
        where: { id: before.id }, data: { automaticCheck },
      })
      await update(false)
      await check()
      assert.equal(+(await pending()).dueAt, +before.dueAt, 'an explicit reminder retains its timing')
      await update(true)
      await prisma.agentTicketWork.update({ where: { id: work.id }, data: { awaitingAnswerAt: new Date() } })
      await check()
      assert.deepEqual(await pending(), before, 'an outstanding question still blocks recovery')
      await prisma.agentTicketWork.update({ where: { id: work.id }, data: { awaitingAnswerAt: null } })
      const stopped = await prisma.run.create({ data: {
        agentId: seed.agentId, ticketWorkId: work.id, threadId: f.ctx.run.threadId, status: 'cancelled',
        createdAt: before.createdAt, finishedAt: before.createdAt,
      } })
      await check()
      assert.deepEqual(await pending(), before, 'a later cancellation keeps the original schedule')
      await prisma.run.delete({ where: { id: stopped.id } })
      const counts = await Promise.all([check(), check()])
      assert.deepEqual(counts.sort(), [0, 1])
      const advanced = await pending()
      assert.equal(advanced.id, before.id)
      assert.equal(+advanced.dueAt, +now)
      assert.match(advanced.note, /current permissions/)
      assert.equal(await check(), 0)
      await prisma.agentReminder.update({ where: { id: before.id }, data: { status: 'fired', firedAt: now } })
      assert.ok(await ensureTicketWorkCheckBack(prisma, { workId: work.id, runId: null, now }))
      const later = await pending()
      assert.equal(await check(), 0)
      assert.deepEqual(await pending(), later)
    } finally {
      await prisma.agentTrigger.update({ where, data: { config, lastFiredAt: trigger.lastFiredAt } })
    }
  })

  it('queues just one real pull-only kickoff without a progress cursor', async () => {
    const { ctx, seed } = fixture()
    const f = await coordinationFixture(ctx, seed, 'ordinary')
    f.remote.openPr = f.remote.background = true
    f.remote.pullUrl = 'https://forge.example/demo/app/pulls/10'
    const real = () => f.check(localFixtureAdmission(f.prisma), true)
    await Promise.all([real(), real()])
    await real()
    const rows = await f.prisma.runThreadPendingMessage.findMany({ where: { threadId: f.work.threadId },
      select: { message: { select: { content: true } } } })
    assert.equal(rows.length, 1)
    assert.match(rows[0]!.message.content, /dev_thread_publish with pullRequestUrl and head/)
  })

  it('wakes once for an unlinked pull on the active stock writer, including during a human question', async () => {
    const { ctx, seed } = fixture()
    const f = await coordinationFixture(ctx, seed, 'ordinary')
    const { remote, prisma, sessionId } = f
    const before = await f.wakes()
    remote.openPr = true
    await f.check()
    assert.equal(await f.wakes(), before, 'link outside the registered repository')
    remote.pullUrl = 'https://forge.example/demo/app/pulls/10'
    remote.queued = randomUUID()
    await f.check()
    remote.queued = null
    remote.hasMore = true
    await f.check()
    remote.hasMore = false
    const where = { id: sessionId }
    remote.beforeParentRead = async () => {
      remote.beforeParentRead = undefined
      await prisma.devTicketWriter.update({ where, data: { prNumber: 10 } })
    }
    await f.check()
    assert.equal(remote.beforeParentRead, undefined)
    await prisma.devTicketWriter.update({ where, data: { prNumber: null } })
    assert.equal(await f.wakes(), before, 'queued, partial and already linked observations')
    remote.question = 'co s tim pls?'
    remote.classification = 'unknown'
    await withPausedGoal(prisma, f.work.id, async () => {
      await f.check(localFixtureAdmission(prisma), true)
      assert.equal(await f.wakes(), before)
      assert.ok((await f.query()).some(item => item.status === 'human' && item.approvalId))
    })
    await f.check()
    await f.check()
    assert.equal(await f.wakes(), before + 1)
    assert.match(f.wakeNotices[0]!, /dev_thread_publish with pullRequestUrl and head/)
    assert.doesNotMatch(f.wakeNotices[0]!, /forge\.example|co s tim|needs a person/)
    assert.equal((await prisma.devTicketWriter.findUniqueOrThrow({ where })).prNumber, null)
    assert.ok((await f.query()).some(item => item.status === 'human' && item.approvalId))
    remote.protectedType = 'approval_request'
    remote.protectedItem = randomUUID()
    await f.check()
    assert.equal(await f.wakes(), before + 2)
    assert.match(f.wakeNotices[1]!, /needs approval/)
    assert.doesNotMatch(f.wakeNotices[1]!, /dev_thread_publish/)
  })

  it('rearms only the automatic hourly check while one writer is demonstrably progressing', async () => {
    const { ctx, seed } = fixture()
    const f = await coordinationFixture(ctx, seed, 'ordinary')
    const { prisma, sessionId, work, task } = f
    const scope = { ...seed, taskId: task.id, workId: work.id }
    const now = new Date()
    const earlier = new Date(+now - 3_700_000)
    await prisma.task.update({ where: { id: task.id }, data: { status: 'in_progress' } })
    f.remote.activity = true
    f.remote.position = 5
    await f.check()
    assert.ok(await ensureTicketWorkCheckBack(prisma, { workId: work.id, runId: null, now: earlier }))
    const current = () => prisma.agentReminder.findFirstOrThrow({ where: { workId: work.id, status: 'pending' } })
    const check = await current()
    const before = await f.wakes()
    const lastRunId = f.remote.latest!
    await prisma.devTicketWriter.update({ where: { id: sessionId }, data: { lastRunId: randomUUID() } })
    assert.equal(await rearmProgressingSession(prisma, scope, check.id, now), false, 'a different turn')
    await prisma.devTicketWriter.update({ where: { id: sessionId }, data: { lastRunId } })
    f.remote.blocked = true
    f.remote.queued = randomUUID()
    await f.check()
    assert.equal(await rearmProgressingSession(prisma, scope, check.id, now), false, 'queued while waiting')
    f.remote.queued = null
    f.remote.blocked = false
    f.remote.position = 6
    await f.check()
    const activity = () => prisma.$queryRaw<{ recent: boolean }[]>`SELECT activity_at IS NOT NULL AS recent
      FROM workflow_progress_cursors WHERE writer_id = ${sessionId}::uuid AND monitor_id = ':ticket'`
    assert.equal((await activity()).some(row => row.recent), true)
    Object.assign(f.remote, { position: 7, malformedTotal: true, pullSummary: 'ok' })
    await f.check()
    assert.equal((await activity()).some(row => row.recent), false, 'malformed total cannot defer')
    Object.assign(f.remote, { position: 8, malformedTotal: false, pullSummary: 'fail', openPr: true })
    await f.check()
    assert.equal(await rearmProgressingSession(prisma, scope, check.id, now), false, 'unlinked open PR')
    assert.equal((await activity()).some(row => row.recent), false)
    await prisma.devTicketWriter.update({ where: { id: sessionId }, data: { prNumber: 10 } })
    await prisma.task.update({ where: { id: task.id }, data: { status: 'review' } })
    Object.assign(f.remote, { position: 9, pullSummary: null, openPr: true })
    await f.check()
    assert.equal((await activity()).some(row => row.recent), true, 'linked open PR keeps progress cursor')
    assert.equal(await rearmProgressingSession(prisma, scope, check.id, now), true, 'linked open PR in review rearms')
    const afterLinked = await current()
    await prisma.agentReminder.update({ where: { id: afterLinked.id }, data: { dueAt: earlier } })
    await prisma.devTicketWriter.update({ where: { id: sessionId }, data: { prNumber: null } })
    await prisma.task.update({ where: { id: task.id }, data: { status: 'in_progress' } })
    Object.assign(f.remote, { openPr: false, closedPulls: 1, pullSummary: 'ok', position: 10 })
    f.remote.pullTime += 20_000
    await f.check()
    await Promise.all([1, 2].map(() => fireTicketWorkReminder(prisma, afterLinked.id, { now })))
    assert.equal(await f.wakes(), before)
    const next = await current()
    assert.notEqual(next.id, afterLinked.id)
    assert.equal(+next.dueAt, +now + 3_600_000)
    assert.equal(await prisma.agentReminder.count({ where: { workId: work.id, status: 'pending' } }), 1)
    assert.equal(await prisma.agentTriggerDelivery.count({ where: { dedupeKey: 'reminder:' + afterLinked.id } }), 0)
    const where = { id: next.id }
    await prisma.agentReminder.update({ where, data: { automaticCheck: false, dueAt: earlier } })
    assert.equal(await rearmProgressingSession(prisma, scope, next.id, now), false, 'explicit reminder with identical text')
    await prisma.agentReminder.update({ where, data: { automaticCheck: true } })
    await prisma.devThreadLink.update({ where: { id: sessionId }, data: { lastCheckedAt: earlier } })
    assert.equal(await rearmProgressingSession(prisma, scope, next.id, now), false, 'stale status')
    await prisma.devThreadLink.update({ where: { id: sessionId }, data: { lastCheckedAt: now, state: 'waiting' } })
    assert.equal(await rearmProgressingSession(prisma, scope, next.id, now), false, 'waiting for input')
    assert.match(await checkTicketSession(prisma, scope), /input/)
    assert.equal(f.classificationInputs.length, 0)
  })

  it('takes a signed notification through the live writer check to one private owner card', async () => {
    const { ctx, seed } = fixture()
    const f = await coordinationFixture(ctx, seed, 'ordinary')
    const { prisma, sessionId, environmentId } = f
    const environment = await prisma.devEnvironment.update({ where: { id: environmentId },
      data: { remoteEnvironmentId: randomUUID() } })
    const executorId = environment.machineId!
    const now = new Date()
    const t3ConnectHost = `t3-${executorId}.t3coderelay.com`
    const keys = generateKeyPairSync('ed25519')
    await prisma.executor.update({ where: { id: executorId }, data: {
      t3ConnectHost, t3ConnectObservedAt: now, activeConnectionEpoch: 1n, lastSeenAt: now,
      machinePublicKey: keys.publicKey.export({ type: 'spki', format: 'der' }).toString('base64url'),
    } })
    await prisma.mcpServerInstance.update({ where: { id: environment.instanceId! }, data: {
      transportConfig: { transport: 'http', url: `https://${t3ConnectHost}/mcp` },
    } })
    // This idle writer has already woken for its turn. Without a durable
    // hint the normal idle cadence cannot pick it up after a ten-second lease.
    await prisma.devTicketWriter.update({ where: { id: sessionId }, data: { lastWake: f.remote.latest } })
    const link = await prisma.devThreadLink.update({ where: { id: sessionId },
      data: { requestCheckAt: now, state: 'idle' } })
    const hint = { environmentId: environment.remoteEnvironmentId!, threadIds: [link.threadId!] }
    const beat = async (offset: number, report: boolean, paused = false) => {
      const at = new Date(+now + offset)
      const payload = { executorId, connectionEpoch: '1', t3ConnectHost, observedAt: at.toISOString(),
        ...(report ? { t3TicketAttention: hint } : {}), ...(paused ? { ownerPaused: true as const } : {}) }
      const bytes = canonicalExecutorPayload('nessie.executor.daemon.heartbeat.v1', payload)
      const signature = sign(null, Buffer.from(bytes), keys.privateKey).toString('base64url')
      const body = ExecutorDaemonHeartbeatRequestSchema.parse({ ...payload, signature })
      return ExecutorDaemonHeartbeatResponseSchema.parse(
        await reportExecutorHeartbeat(prisma, body as never, at, 'fixture', undefined, ticketLaunchGrants))
    }
    const claim = () => claimDevThreadChecks(prisma, now, f.work.id, sessionId)
    assert.deepEqual((await beat(1, false)).t3TicketWatch, hint)
    assert.deepEqual(await claim(), [])
    f.remote.child = true
    const before = await f.wakes()
    assert.deepEqual((await beat(2, true)).t3TicketWatch, hint)
    assert.deepEqual((await claim()).map(row => row.id), [sessionId])
    f.remote.failRead = true
    await assert.rejects(f.check())
    assert.deepEqual(await claim(), [], 'the lease prevents an immediate double claim')
    f.remote.failRead = false
    assert.ok((await prisma.devThreadLink.findUniqueOrThrow({ where: { id: sessionId } })).requestHintAt)
    const retry = await claimDevThreadChecks(prisma, new Date(+now + 11_000), f.work.id)
    assert.deepEqual(retry.map(row => row.id), [sessionId])
    const readLink = () => prisma.devThreadLink.findUniqueOrThrow({ where: { id: sessionId } })
    f.remote.failChild = true
    await f.check()
    assert.ok((await readLink()).requestHintAt, 'an incomplete reviewer read is not a negative observation')
    assert.equal(await f.wakes(), before)
    f.remote.failChild = false
    f.remote.noCard = true
    await f.check()
    assert.ok((await readLink()).requestHintAt, 'an approval ID alone is not a private delivery receipt')
    assert.equal(await f.wakes(), before + 1)
    f.remote.noCard = false
    await f.check()
    assert.equal((await readLink()).requestHintAt, null)
    assert.deepEqual((await beat(3, true)).t3TicketWatch, hint)
    assert.deepEqual((await claim()).map(row => row.id), [sessionId])
    f.remote.beforeChildRead = async () => {
      f.remote.beforeChildRead = undefined
      await beat(4, true)
    }
    await f.check()
    assert.ok((await readLink()).requestHintAt, 'the newer hint survives the older observation')
    assert.deepEqual((await claim()).map(row => row.id), [sessionId])
    await f.check()
    assert.equal((await readLink()).requestHintAt, null)
    assert.equal(await f.wakes(), before + 1)
    const alerts = (await f.query()).filter(item => item.verdict === 'approval')
    assert.equal(alerts.length, 1)
    const id = alerts[0]!.approvalId
    assert.ok(id)
    assert.equal(await prisma.userAlert.count({ where: { approvalRequestId: id, userId: seed.editorId,
      messageId: { not: null } } }), 1)
    assert.equal((await beat(5, true, true)).t3TicketWatch, undefined)
    assert.deepEqual(await claim(), [])
    assert.equal(f.sentAnswers.size + f.classificationInputs.length, 0)
  })

  it('a signed connection can bring forward only a fresh check of its own active writer', async () => {
    const { ctx, seed } = fixture()
    const f = await coordinationFixture(ctx, seed, 'ordinary')
    const { prisma, sessionId, environmentId } = f
    const now = new Date()
    const physical = randomUUID()
    const env = await prisma.devEnvironment.update({ where: { id: environmentId },
      data: { remoteEnvironmentId: physical } })
    const where = { id: sessionId }
    const link = await prisma.devThreadLink.update({ where, data: { requestCheckAt: now } })
    const report = { environmentId: physical, threadIds: [link.threadId!] }
    const exchange = (input?: typeof report, machine = env.machineId!) =>
      prisma.$transaction(tx => exchangeTicketWatch(tx, machine, input, now, ticketLaunchGrants))
    const check = () => claimDevThreadChecks(prisma, now, f.work.id)
    assert.deepEqual(await exchange(), report)
    assert.equal(await exchange(report, randomUUID()), undefined)
    await exchange({ ...report, environmentId: randomUUID() })
    await exchange({ ...report, threadIds: ['other'] })
    assert.equal((await check()).length, 0)
    // The first transaction owns the link while the hint arrives. A revoked
    // grant must be seen after the link lock, and a valid hint must not be skipped.
    const underLock = async (revoke: boolean) => {
      let pending!: Promise<unknown>
      let started!: () => void
      const start = new Promise<void>(resolve => { started = resolve })
      await prisma.$transaction(async tx => {
        await tx.$queryRaw`SELECT id FROM dev_thread_links WHERE id = ${sessionId}::uuid FOR UPDATE`
        pending = prisma.$transaction(t => {
          started()
          return exchangeTicketWatch(t, env.machineId!, report, now, ticketLaunchGrants)
        })
        await Promise.race([start, pending])
        if (revoke) await tx.toolRegistryEntry.updateMany({ where: { mcpInstanceId: env.instanceId! },
          data: { enabled: false } })
      })
      return pending
    }
    assert.deepEqual(await underLock(false), report)
    assert.deepEqual(await claimDevThreadChecks(prisma, now, f.work.id, randomUUID()), [])
    assert.deepEqual((await claimDevThreadChecks(prisma, now, f.work.id, sessionId)).map(c => c.id), [sessionId])
    assert.equal((await check()).length, 0)
    assert.equal((await prisma.devThreadLink.findUniqueOrThrow({ where })).state, link.state)
    assert.equal(f.classificationInputs.length, 0)
    assert.equal(f.sentAnswers.size, 0)
    await prisma.devTicketWriter.update({ where, data: { pendingTurn: randomUUID(), pendingDigest: 'pending' } })
    assert.equal(await exchange(report), undefined)
    await prisma.devTicketWriter.update({ where, data: { pendingTurn: null, pendingDigest: null } })
    assert.equal(await underLock(true), undefined, 'revoking the tool immediately stops the watch')
    assert.equal((await check()).length, 0)
  })
}
