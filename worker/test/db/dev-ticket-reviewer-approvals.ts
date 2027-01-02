import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { it } from 'node:test'
import { workflowStarter } from '@nessie/schemas'
import { ticketTimeline } from '@nessie/mcp-manage'
import { readWriter, recordThreadEvidence } from '../../src/run/dev-ticket-writer.js'
import { runDevThread } from '../../src/run/dev-thread-tools.js'
import { registerContinuationHistoryTest } from './dev-ticket-continuation-history.js'
import { coordinationFixture, type Parent } from './dev-ticket-coordination-fixture.js'
import type { TicketWorkSeed } from './ticket-work-fixture.js'

export function registerReviewerApprovalTests(fixture: () => { ctx: Parent; seed: TicketWorkSeed }) {
  registerContinuationHistoryTest(fixture)
  it('recovers an earlier visible delegation behind the request cursor without reopening the reviewer', async () => {
    const { ctx, seed } = fixture()
    for (const permitted of [false, true]) {
      const f = await coordinationFixture(ctx, seed, 'ordinary')
      f.remote.childOrigin = permitted ? f.remote.latest! : randomUUID()
      f.finish()
      await f.send('Check the next revision')
      assert.notEqual(f.remote.latest, f.remote.childOrigin)
      f.remote.priorChild = true
      f.remote.position = 2769
      const where = { id: f.sessionId }
      await f.prisma.devThreadLink.update({ where, data: { pollPosition: 2769,
        ticketHistoryScan: { parent: 'before-a-move', cursor: 88, due: Date.now() + 3_600_000 } } })
      const before = await f.wakes()
      const scan = async () => (await f.prisma.devThreadLink.findUniqueOrThrow({ where }))
        .ticketHistoryScan as { parent: string; cursor: number; due: number }
      const start = f.calls.length
      await f.check()
      const first = await scan()
      assert.equal(first.cursor, 1, 'a different parent starts at the first directory page')
      assert.notEqual(first.parent, 'before-a-move')
      assert.ok(first.due > Date.now())
      // Another worker can resume with only the saved checkpoint and the live binding.
      await f.prisma.devThreadLink.update({ where, data: { ticketHistoryScan: { ...first, due: 0 } } })
      await f.check()
      const complete = await scan()
      assert.equal(complete.cursor, 0)
      assert.ok(complete.due > Date.now() + 3_500_000)
      await f.check()
      assert.deepEqual(f.calls.slice(start).filter(c => c.name === 't3_thread_list' && !c.args.statuses)
        .map(c => c.args.cursor), [0, 1])
      const rows = await f.prisma.devTicketSessionHistory.findMany({ where: { writerId: f.sessionId } })
      assert.equal(rows.filter(r => r.role === 'child').length, Number(permitted))
      assert.equal((await f.prisma.devThreadLink.findUniqueOrThrow({ where })).pollPosition, 2769)
      assert.equal(await f.wakes(), before)
      const proof = f.calls.filter(c => c.name === 't3_thread_read'
        && c.args.itemId === 'turn-item:delegated-task:command%3Afixture')
      assert.equal(proof.length, 1, 'one item check, even across repeated polls')
      assert.equal(f.calls.some(c => c.name === 't3_thread_read'
        && c.args.threadId === 'thread:delegated-task:command%3Afixture'), false)
      assert.equal(f.classificationInputs.length, 0)
    }
  })

  it('recovers only the earlier visible review after a turn without a project audience finishes', async () => {
    const { ctx, seed } = fixture()
    for (const [earlier, monitor] of [[false, false], [true, false], [false, true], [true, true]] as const) {
      const f = await coordinationFixture(ctx, seed, 'ordinary')
      const visible = f.remote.latest!
      f.finish()
      await f.send('Recheck the publication')
      const latest = f.remote.latest!
      assert.notEqual(latest, visible)
      assert.equal(await f.prisma.$executeRaw`UPDATE dev_ticket_turns SET receipt = receipt - 'audience'
        WHERE writer_id = ${f.sessionId}::uuid AND run_id = ${latest} AND receipt ? 'audience'`, 1)
      f.remote.childOrigin = earlier ? visible : latest
      f.remote.priorChild = true
      f.remote.position = 2769
      const where = { id: f.sessionId }
      const read = () => f.prisma.devThreadLink.findUniqueOrThrow({ where })
      await f.prisma.devThreadLink.update({ where, data: { pollPosition: 2769 } })
      f.remote.monitor = monitor
      await f.check()
      assert.equal((await read()).ticketHistoryScan, null, 'a busy private turn does not start a scan')
      f.finish()
      const initial = await f.wakes()
      if (monitor) {
        f.remote.background = true
        await f.check()
        assert.equal((await read()).ticketHistoryScan, null, 'a command still prevents the private scan')
        f.remote.background = false
        f.remote.blocked = true
        await f.check()
        assert.equal((await read()).ticketHistoryScan, null, 'a thread wait still prevents the private scan')
        f.remote.blocked = false
      }
      await f.check()
      const first = (await read()).ticketHistoryScan as { parent: string; cursor: number; due: number }
      assert.equal(first.cursor, 1)
      const before = await f.wakes()
      if (monitor) {
        assert.equal(before, initial, 'a monitor keeps the parent busy')
        assert.equal((await read()).state, 'working')
      }
      await f.prisma.devThreadLink.update({ where, data: { ticketHistoryScan: { ...first, due: 0 } } })
      await f.check()
      const children = await f.prisma.devTicketSessionHistory.count({ where: { writerId: f.sessionId, role: 'child' } })
      assert.equal(children, Number(earlier))
      assert.equal((await read()).pollPosition, 2769)
      assert.equal(await f.wakes(), before)
      assert.equal(f.calls.some(c => c.name === 't3_thread_read'
        && c.args.threadId === 'thread:delegated-task:command%3Afixture'), false)
      assert.equal(f.classificationInputs.length, 0)
    }
  })

  it('records a short completed delegation only when its originating turn is visible', async () => {
    const { ctx, seed } = fixture()
    const f = await coordinationFixture(ctx, seed, 'ordinary')
    f.remote.completedChild = true
    f.remote.childOrigin = randomUUID()
    const children = () => f.prisma.devTicketSessionHistory.count({ where: {
      writerId: f.sessionId, role: 'child',
    } })
    await f.check()
    assert.equal(await children(), 0)
    f.remote.childOrigin = undefined
    await f.check()
    assert.equal(await children(), 1, 'a second thread without a delegation item cannot be inferred')
    assert.equal((await f.query()).filter(row => row.verdict === 'approval').length, 0)
    assert.equal(f.calls.some(c => c.name === 't3_thread_read'
      && c.args.threadId === 'thread:delegated-task:command%3Afixture'), false)
  })

  it('follows a started continuation behind a queue and links its reviewer only with a visible origin', async () => {
    const { ctx, seed } = fixture()
    for (const privateInput of [true, false]) {
      const f = await coordinationFixture(ctx, seed, 'ordinary')
      const prior = f.remote.latest!
      f.remote.carry = { prior, privateInput }
      f.remote.latest = randomUUID()
      f.remote.queued = randomUUID()
      f.remote.child = true
      f.remote.quietChild = true
      const before = await f.wakes()
      const current = async () => (await readWriter(f.prisma, f.sessionId))!.lastRunId
      f.remote.queueStarted = true
      await f.check()
      assert.equal(await current(), prior, 'contradictory queue evidence does not move the writer')
      f.remote.queueStarted = false
      await f.check()
      await f.check()
      assert.equal(await current(), f.remote.latest)
      const rows = await f.prisma.devTicketTurn.findMany({ where: { writerId: f.sessionId } })
      assert.equal(rows.filter(r => r.runId === f.remote.latest).length, 1)
      assert.ok(!rows.some(r => r.runId === f.remote.queued))
      assert.equal(await f.prisma.devTicketSessionHistory.count({ where: {
        writerId: f.sessionId, role: 'child',
      } }), Number(!privateInput))
      assert.equal(await f.wakes(), before)
      if (privateInput) continue
      const sessionId = f.sessionId
      const read = await runDevThread('dev_thread_read', { sessionId }, f.ctx, f.connect, f.routes)
      assert.match(JSON.stringify(read), /continuation/)
      assert.doesNotMatch(JSON.stringify(read), /withheld input/)
      const result = await runDevThread('dev_thread_wait', { sessionId, timeoutMs: 1 }, f.ctx, f.connect, f.routes)
      assert.ok('runId' in result && result.runId === f.remote.latest)
      assert.equal(f.calls.find(c => c.name === 't3_thread_wait')?.args.runId, f.remote.latest)
    }
  })

  it('routes a delegated approval privately for an ordinary writer with no parent questions', async () => {
    const { ctx, seed } = fixture()
    const f = await coordinationFixture(ctx, seed, 'ordinary')
    assert.equal((await f.query()).length, 0)
    f.remote.child = true
    f.remote.link = 'https://t3.example/parent'
    await Promise.all([f.check(), f.check()])
    await f.check()
    const rows = await f.query()
    const history = await f.prisma.devTicketSessionHistory.findMany({ where: { writerId: f.sessionId } })
    assert.equal(history.length, 2, 'repeated sweeps index the parent and exact delegate once, never a fork')
    const parent = history.find(item => item.role === 'writer')!
    const reviewer = history.find(item => item.role === 'child')!
    assert.equal(reviewer.parentKey, parent.sessionKey)
    assert.equal(reviewer.wasBound, false)
    assert.equal(parent.wasBound, true)
    assert.doesNotMatch(JSON.stringify(history), /command%3Afixture|protected prompt text/)
    assert.equal(rows.filter(row => row.kind === 'questions').length, 1)
    assert.equal(rows.filter(row => row.verdict === 'approval').length, 1)
    const child = rows.find(row => row.verdict === 'approval')!
    assert.ok(child.approvalId)
    const notice = await f.prisma.approvalRequest.findUniqueOrThrow({ where: { id: child.approvalId } })
    assert.equal((notice.context as { openUrl: string }).openUrl, f.remote.link, 'use the first committed snapshot')
    assert.equal(await f.prisma.userAlert.count({ where: { userId: seed.editorId,
      approvalRequestId: child.approvalId } }), 1)
    assert.equal(f.sentAnswers.size, 0)
    assert.equal(f.classificationInputs.length, 0)
    f.remote.queued = randomUUID()
    await assert.rejects(runDevThread('dev_thread_publish', { sessionId: f.sessionId, head: 'a'.repeat(40) },
      f.ctx, f.connect, f.routes, async () => assert.fail('must not publish ahead of queued work')),
    /follow-up queued/)
    await f.check()
    assert.equal((await readWriter(f.prisma, f.sessionId))?.lastRunId, f.remote.latest)
    assert.equal((await f.query()).find(row => row.id === child.id)?.status, 'human')
    f.remote.queued = null
    f.remote.childOrigin = f.remote.latest!
    f.remote.child = false
    f.finish()
    await f.send('Review the next revision')
    f.remote.child = true
    await f.check()
    assert.equal((await f.query()).filter(row => row.verdict === 'approval').length, 1)
    const expired = await f.prisma.approvalRequest.findUniqueOrThrow({ where: { id: child.approvalId } })
    assert.equal(expired.status, 'expired', 'a pending child does not carry its card into the next turn')
  })

  it('records a verified reviewer behind a queue before it needs approval, without waking the agent', async () => {
    const { ctx, seed } = fixture()
    for (const waiting of [false, true]) {
      const f = await coordinationFixture(ctx, seed, 'ordinary')
      if (waiting) f.finish()
      const where = { id: f.sessionId }
      const pending = new Date()
      await f.prisma.devThreadLink.update({ where, data: { requestHintAt: pending, pollPosition: 23 } })
      const before = await f.wakes()
      const children = () => f.prisma.devTicketSessionHistory.count({ where: {
        writerId: f.sessionId, role: 'child',
      } })
      f.remote.child = true
      f.remote.quietChild = true
      f.remote.queued = randomUUID()
      f.remote.cancelled = waiting
      f.remote.position = 29
      f.remote.childOrigin = randomUUID()
      await f.check()
      assert.equal(await children(), 0, 'an unrelated turn cannot establish a binding')
      f.remote.childOrigin = f.remote.latest!
      await f.check()
      await f.check()
      assert.equal(await children(), 1)
      assert.equal(await f.wakes(), before)
      assert.equal((await f.query()).length, 0)
      const link = await f.prisma.devThreadLink.findUniqueOrThrow({ where })
      assert.equal(link.pollPosition, 23)
      assert.equal(link.requestHintAt?.getTime(), pending.getTime())
      f.remote.quietChild = false
      await f.check()
      await f.check()
      assert.equal(await children(), 1)
      assert.equal(await f.wakes(), before + 1)
      assert.equal((await f.query()).filter(row => row.verdict === 'approval').length, 1)
    }
  })

  it('does not scan a private reviewer behind an unstarted cancellation', async () => {
    const { ctx, seed } = fixture()
    const f = await coordinationFixture(ctx, seed, 'ordinary')
    const original = f.remote.latest
    assert.ok(original)
    assert.equal(await f.prisma.$executeRaw`UPDATE dev_ticket_turns SET receipt = receipt - 'audience'
      WHERE writer_id = ${f.sessionId}::uuid AND run_id = ${original} AND receipt ? 'audience'`, 1)
    f.finish()
    f.remote.child = true
    f.remote.queued = randomUUID()
    f.remote.cancelled = true
    const before = await f.wakes()
    await f.check()
    assert.equal(f.remote.childLists, 0)
    f.remote.child = false
    await f.check()
    await assert.rejects(runDevThread('dev_thread_read', { sessionId: f.sessionId }, f.ctx, f.connect, f.routes),
      /just started another turn/)
    assert.equal(await f.wakes(), before)
    assert.equal((await f.query()).length, 0)
  })

  it('keeps reviewer approvals visible behind a cancelled follow-up that never started', async () => {
    const { ctx, seed } = fixture()
    const f = await coordinationFixture(ctx, seed, 'ordinary')
    const original = f.remote.latest
    assert.ok(original)
    f.finish()
    f.remote.child = true
    f.remote.monitor = true
    f.remote.queued = randomUUID()
    f.remote.cancelled = true
    const before = await f.wakes()
    f.remote.queueStarted = true
    await f.check()
    f.remote.queueStarted = false
    f.remote.childOrigin = randomUUID()
    await f.check()
    assert.equal(await f.wakes(), before, 'a started turn or unrelated child cannot reuse the old audience')
    assert.equal(f.remote.childLists, 0)
    f.remote.childOrigin = original
    const read = await runDevThread('dev_thread_read', { sessionId: f.sessionId }, f.ctx, f.connect, f.routes)
    assert.ok('childApprovalPending' in read && read.childApprovalPending)
    await f.check()
    await f.check()
    assert.equal(await f.wakes(), before + 1)
    const notices = (await f.query()).filter(row => row.verdict === 'approval')
    assert.equal(notices.length, 1)
    assert.equal(notices[0]?.runId, original)
    assert.ok(notices[0]?.approvalId)
    assert.equal(await f.prisma.userAlert.count({ where: { userId: seed.editorId,
      approvalRequestId: notices[0].approvalId } }), 1)
    f.remote.monitor = false
    f.remote.child = false
    await f.check()
    await f.check()
    const card = await f.prisma.approvalRequest.findUniqueOrThrow({ where: { id: notices[0].approvalId } })
    assert.equal(card.status, 'expired')
    assert.equal(await f.wakes(), before + 2)
    assert.equal((await readWriter(f.prisma, f.sessionId))?.lastRunId, original)
    assert.equal(f.sentAnswers.size, 0)
    assert.equal(f.classificationInputs.length, 0)
  })

  async function coordinatedWriter() {
    const { ctx, seed } = fixture()
    const f = await coordinationFixture(ctx, seed, 'backend')
    const architect = await f.assign('architect')
    const tester = await f.assign('tester')
    await architect.finish('Reviewed design')
    await tester.finish('Acceptance criteria')
    await f.release(architect.item.id)
    await f.release(tester.item.id)
    await f.check()
    return f
  }

  it('closes one coordinated card when reviewers finish behind two cancelled messages', async () => {
    const f = await coordinatedWriter()
    const original = f.remote.latest
    assert.ok(original)
    f.finish()
    f.remote.queued = randomUUID()
    f.remote.cancelled = true
    f.remote.child = true
    const before = await f.wakes()
    f.remote.earlierCancellation = f.remote.queued
    await f.check()
    assert.equal(await f.wakes(), before, 'duplicate run IDs are not evidence')
    f.remote.earlierCancellation = randomUUID()
    const sent = f.messages.size
    await f.check()
    const notice = (await f.query()).find(row => row.verdict === 'approval')
    assert.ok(notice?.approvalId)
    const card = () => f.prisma.approvalRequest.findUniqueOrThrow({ where: { id: notice.approvalId! } })
    assert.equal(notice.runId, original)
    assert.equal(await f.wakes(), before + 1)
    f.remote.child = false
    f.remote.monitor = true
    await f.check()
    assert.equal((await card()).status, 'pending')
    f.remote.monitor = false
    for (const state of ['queued', 'running'] as const) {
      f.remote.heldRun = state
      await f.check()
      assert.equal((await card()).status, 'pending')
      assert.equal(await f.wakes(), before + 1)
      await assert.rejects(runDevThread('dev_thread_read', { sessionId: f.sessionId }, f.ctx, f.connect, f.routes),
        /just started another turn/)
    }
    f.remote.heldRun = null
    f.remote.hasMore = true
    await f.check()
    assert.equal((await card()).status, 'pending')
    f.remote.hasMore = false
    await f.check()
    await f.check()
    assert.equal((await card()).status, 'expired')
    const read = await runDevThread('dev_thread_read', { sessionId: f.sessionId }, f.ctx, f.connect, f.routes)
    assert.ok('entries' in read && Array.isArray(read.entries))
    assert.ok(!('childApprovalPending' in read))
    assert.equal(await f.wakes(), before + 2, 'only one further wake when the writer is done')
    assert.equal((await f.query()).filter(row => row.key === 'turn:' + original).length, 1)
    assert.equal(f.messages.size, sent, 'a completion is not a new instruction')
    assert.equal((await readWriter(f.prisma, f.sessionId))?.lastRunId, original)
    assert.equal(f.sentAnswers.size, 0)
    assert.equal(f.classificationInputs.length, 0)
  })

  it('reports an interrupted writer as interrupted even when a cancelled message is latest', async () => {
    const f = await coordinatedWriter()
    f.remote.child = true
    await f.check()
    const notice = (await f.query()).find(row => row.verdict === 'approval')
    assert.ok(notice?.approvalId)
    f.remote.queued = randomUUID()
    f.remote.cancelled = true
    f.remote.child = false
    f.finish('interrupted')
    await f.check()
    const card = await f.prisma.approvalRequest.findUniqueOrThrow({ where: { id: notice.approvalId } })
    assert.equal(card.status, 'expired')
    assert.equal((await f.query()).find(r => r.key === 'turn:' + f.remote.latest)?.status, 'interrupted')
  })

  it('preserves workflow dependencies and reports only proven failures behind a cancellation', async () => {
    const { ctx, seed } = fixture()
    const { prisma: db } = ctx
    for (const [initial, terminal, expected] of [
      ['completed', 'completed', 'completed'], ['running', 'completed', 'running'],
      ['running', 'interrupted', 'interrupted'],
    ] as const) {
      const f = await coordinationFixture(ctx, seed, 'ordinary')
      const where = { id: f.sessionId }
      const w = await db.devTicketWriter.findUniqueOrThrow({ where })
      const link = await db.devThreadLink.findUniqueOrThrow({ where })
      const { client } = await f.connect()
      const thread = link.threadId
      assert.ok(thread)
      const page = async () => ticketTimeline(db, link, await client.read(thread, { limit: 100 }))
      if (initial === 'completed') f.finish()
      const before = await page()
      f.finish(terminal)
      f.remote.queued = randomUUID()
      f.remote.cancelled = true
      f.remote.hasMore = true
      const partial = await page()
      f.remote.hasMore = false
      const after = await page()
      assert.equal(after.endedBeforeCancellation, w.lastRunId)
      // A workflow revision is immutable. Keep it and its writers in a
      // transaction so the suite can remove the team after testing.
      const rollback = new Error('rollback workflow fixture')
      await assert.rejects(db.$transaction(async tx => {
        const graph = JSON.parse(JSON.stringify(workflowStarter('Blank')))
        const definition = await tx.workflowDefinition.create({ data: { name: 'Reviewer cancellation',
          organizationId: seed.organizationId, teamId: seed.teamId, graph } })
        const revision = await tx.workflowRevision.create({ data: { definitionId: definition.id, version: 1, graph } })
        const installation = await tx.workflowInstallationV2.create({ data: { revisionId: revision.id } })
        const run = await tx.workflowRunV2.create({ data: { delegatedActorId: seed.editorId,
          taskId: f.task.id, installationId: installation.id, revisionId: revision.id,
          event: 'manual', cursor: {}, status: 'running' } })
        assert.ok(w.branch && w.canonicalRepository && w.lastRunId)
        const unit = await tx.workUnit.create({ data: { workflowRunId: run.id, repository: w.canonicalRepository,
          workspace: 'fixture', branch: w.branch, generation: w.generation } })
        await tx.devTicketWriter.update({ where, data: { workUnitId: unit.id } })
        const writer = await readWriter(tx, f.sessionId)
        assert.ok(writer && writer.workUnitId === unit.id)
        const cases = [[before, initial], [partial, initial], [after, expected], [after, expected]] as const
        for (const [snapshot, status] of cases) {
          await recordThreadEvidence(tx, writer, snapshot)
          const saved = await tx.devTicketWriter.findUniqueOrThrow({ where })
          assert.equal(saved.lastRunId, w.lastRunId)
          const observation = saved.observed as { runId: string; status: string }
          assert.equal(observation.runId, w.lastRunId)
          assert.equal(observation.status, status)
        }
        throw rollback
      }), error => error === rollback)
    }
  })

  it('expires a coordinated notice on an outside turn', () => checkSupersession(false))
  it('expires the older notice if an outside turn overtakes an unpolled send', () => checkSupersession(true))

  async function checkSupersession(missed: boolean) {
    const f = await coordinatedWriter()
    const original = f.remote.latest
    assert.ok(original)
    f.remote.child = true
    f.remote.runless = true
    await f.check()
    assert.ok(!(await f.query()).some(row => row.verdict === 'approval'),
      'a native child with no proof must stay private')
    f.remote.queued = randomUUID()
    const queuedWakes = await f.wakes()
    f.remote.runless = false
    const read = await runDevThread('dev_thread_read', { sessionId: f.sessionId }, f.ctx, f.connect, f.routes)
    assert.ok('childApprovalPending' in read && read.childApprovalPending)
    await f.check()
    assert.equal(await f.wakes(), queuedWakes + 1, 'a reviewer can block after the follow-up queues')
    const child = (await f.query()).find(row => row.verdict === 'approval')
    assert.ok(child?.approvalId)
    assert.equal(child.runId, original)
    const approval = () => f.prisma.approvalRequest.findUniqueOrThrow({ where: { id: child.approvalId! } })
    await f.check()
    assert.equal(await f.wakes(), queuedWakes + 1, 'a queued message cannot cause a duplicate notice')
    assert.equal((await approval()).status, 'pending', 'the original turn still runs with another queued')
    f.remote.cancelled = true
    const afterCancel = await runDevThread('dev_thread_read', { sessionId: f.sessionId }, f.ctx, f.connect, f.routes)
    assert.ok('childApprovalPending' in afterCancel && afterCancel.childApprovalPending)
    await f.check()
    assert.equal((await approval()).status, 'pending', 'a cancelled follow-up preserves the original card')
    assert.equal((await f.query()).filter(row => row.verdict === 'approval').length, 1)
    f.remote.queued = null
    f.remote.cancelled = false
    f.remote.childOrigin = original
    // Simulate a committed send between polls. The next read sees a third turn.
    const recorded = missed ? randomUUID() : original
    if (missed) await f.prisma.devTicketWriter.update({ where: { id: f.sessionId }, data: { lastRunId: recorded } })
    f.remote.latest = randomUUID()
    const before = await f.wakes()
    await f.check()
    assert.equal((await readWriter(f.prisma, f.sessionId))?.lastRunId, recorded)
    assert.equal(await f.wakes(), before)
    assert.equal((await f.query()).find(row => row.id === child.id)?.status, 'closed')
    assert.equal((await approval()).status, 'expired')
  }
}
