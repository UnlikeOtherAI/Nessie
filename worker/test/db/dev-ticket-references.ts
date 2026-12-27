import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { it } from 'node:test'
import type { Prisma } from '@prisma/client'
import { ticketLaunchGrants } from '@nessie/mcp-manage'
import { exchangeTicketWatch } from '@nessie/executor-manage'
import { claimDevThreadChecks } from '../../src/control/dev-thread-requests.js'
import { ensureTicketWorkCheckBack } from '@nessie/team-admin'
import { fireTicketWorkReminder } from '../../src/control/agent-reminder-fire.js'
import { checkTicketSession, rearmProgressingSession } from '../../src/control/ticket-session-check.js'
import { runDevThread } from '../../src/run/dev-thread-tools.js'
import { ticketReferences } from '../../src/run/dev-ticket-references.js'
import { coordinationFixture, type Parent } from './dev-ticket-coordination-fixture.js'
import type { TicketWorkSeed } from './ticket-work-fixture.js'

export function referenceTests(fixture: () => { ctx: Parent; seed: TicketWorkSeed }) {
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
    const old = randomUUID()
    const requestKey = randomUUID()
    const threadId = randomUUID()
    const link = await prisma.devThreadLink.findUniqueOrThrow({ where: { id: sessionId } })
    const writer = await prisma.devTicketWriter.findUniqueOrThrow({ where: { id: sessionId } })
    await prisma.devThreadLink.create({ data: { ...link, organizeState: undefined, id: old, requestKey,
      state: 'closed', threadId } })
    await prisma.devTicketWriter.create({ data: {
      id: old, requestKey, sessionId: threadId, taskId: writer.taskId, workId: writer.workId,
      projectId: writer.projectId, organizationId: writer.organizationId, teamId: writer.teamId,
      agentId: writer.agentId, assignmentRevision: writer.assignmentRevision, generation: writer.generation,
      machineId: writer.machineId, source: 't3', intent: writer.intent as Prisma.InputJsonValue,
      releasedAt: new Date(), withdrawnAt: new Date(),
    } })
    const owned = (await list(a)).sessions
    assert.equal(owned.length, 2)
    assert.equal(owned.find(row => row.sessionId === old)?.released, true)
    assert.equal(owned.every(row => !row.statusOnly && row.ownerTicketId === a.task.id), true)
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

  it('rearms only the automatic hourly check while one writer is demonstrably progressing', async () => {
    const { ctx, seed } = fixture()
    const f = await coordinationFixture(ctx, seed, 'ordinary')
    const { prisma, sessionId, work, task } = f
    const scope = { ...seed, taskId: task.id, workId: work.id }
    const now = new Date()
    const earlier = new Date(+now - 3_700_000)
    await prisma.task.update({ where: { id: task.id }, data: { status: 'in_progress' } })
    await prisma.devThreadLink.update({ where: { id: sessionId },
      data: { state: 'working', updatedAt: now, lastCheckedAt: now } })
    assert.ok(await ensureTicketWorkCheckBack(prisma, { workId: work.id, runId: null, now: earlier }))
    const current = () => prisma.agentReminder.findFirstOrThrow({ where: { workId: work.id, status: 'pending' } })
    const check = await current()
    const before = await f.wakes()
    await Promise.all([1, 2].map(() => fireTicketWorkReminder(prisma, check.id, { now })))
    assert.equal(await f.wakes(), before)
    const next = await current()
    assert.notEqual(next.id, check.id)
    assert.equal(+next.dueAt, +now + 3_600_000)
    assert.equal(await prisma.agentReminder.count({ where: { workId: work.id, status: 'pending' } }), 1)
    assert.equal(await prisma.agentTriggerDelivery.count({ where: { dedupeKey: 'reminder:' + check.id } }), 0)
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
    let pending!: Promise<unknown>
    let started!: () => void
    const start = new Promise<void>(resolve => { started = resolve })
    await prisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM dev_thread_links WHERE id = ${sessionId}::uuid FOR UPDATE`
      pending = prisma.$transaction(t => exchangeTicketWatch(t, env.machineId!, report, now, async (...args) => {
        const grant = await ticketLaunchGrants(...args)
        started()
        return grant
      }))
      await Promise.race([start, pending])
    })
    await pending
    assert.deepEqual(await claimDevThreadChecks(prisma, now, f.work.id, randomUUID()), [])
    assert.deepEqual((await claimDevThreadChecks(prisma, now, f.work.id, sessionId)).map(c => c.id), [sessionId])
    assert.equal((await check()).length, 0)
    assert.equal((await prisma.devThreadLink.findUniqueOrThrow({ where })).state, link.state)
    assert.equal(f.classificationInputs.length, 0)
    assert.equal(f.sentAnswers.size, 0)
    await prisma.devTicketWriter.update({ where, data: { pendingTurn: randomUUID(), pendingDigest: 'pending' } })
    assert.equal(await exchange(report), undefined)
    await prisma.devTicketWriter.update({ where, data: { pendingTurn: null, pendingDigest: null } })
    await prisma.toolRegistryEntry.updateMany({ where: { mcpInstanceId: env.instanceId! }, data: { enabled: false } })
    assert.equal(await exchange(report), undefined, 'revoking the tool immediately stops the watch')
    assert.equal((await check()).length, 0)
  })
}
