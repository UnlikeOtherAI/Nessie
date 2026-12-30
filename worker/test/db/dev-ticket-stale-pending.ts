import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { it } from 'node:test'
import { APPROVAL_ACTIONS } from '@nessie/schemas'
import { createConsumedSourceSink } from '@nessie/runtime/consumed-source-sink'
import { t3TurnBusy } from '@nessie/mcp-manage'
import { runDevThread } from '../../src/run/dev-thread-tools.js'
import { readWriter, recordThreadEvidence } from '../../src/run/dev-ticket-writer.js'
import {
  clearProvenStalePending,
  readProvenStalePendingIds,
} from '../../src/run/dev-ticket-stale-pending.js'
import { coordinationFixture, type Parent } from './dev-ticket-coordination-fixture.js'
import { fixtureStart } from './dev-ticket-writer.js'
import type { TicketWorkSeed } from './ticket-work-fixture.js'

export function registerStalePendingTests(fixture: () => { ctx: Parent; seed: TicketWorkSeed }) {
  it('wakes completed turns and clears busy fences only for proven stale prior-run questions', async () => {
    const { ctx, seed } = fixture()
    const f = await coordinationFixture(ctx, seed, 'ordinary')
    const run1 = f.remote.latest!
    const oldQuestion = 'How should legacy calculation rates behave without a pilot flag?'
    const oldReqId = f.questionKey(oldQuestion)
    const readLastWake = () => f.prisma.devTicketWriter.findUniqueOrThrow({
      where: { id: f.sessionId }, select: { lastWake: true, observed: true },
    })

    // 1. Record a real question on run1 while run1 is active (classified unknown -> human).
    f.remote.classification = 'unknown'
    f.remote.question = oldQuestion
    f.remote.questionRunId = run1
    await f.check()
    const afterAsk = await f.query()
    const qRow = afterAsk.find(row => row.kind === 'question' && row.requestId === oldReqId)
    assert.ok(qRow)
    assert.equal(qRow.runId, run1)
    assert.equal(qRow.status, 'human')

    // 2. Start run2 while T3 leaves run1's async question counted in pendingRequestCount.
    f.ctx.consumedSources = createConsumedSourceSink()
    await f.send('Continue verifying the remaining criteria on the branch.')
    const run2 = f.remote.latest!
    assert.notEqual(run2, run1)

    // While run2 is still active, poll 1 closes run1's question row; poll 2 proves the leftover
    // pendingRequestCount is strictly stale so the live link reports working/null without waking CTO.
    const wakesBeforeRun2Poll = await f.wakes()
    await f.check()
    const closedRow = (await f.query()).find(row => row.id === qRow.id)
    assert.equal(closedRow?.status, 'closed')
    assert.equal(await f.wakes(), wakesBeforeRun2Poll)

    await f.check()
    const linkDuringRun2 = await f.prisma.devThreadLink.findUniqueOrThrow({ where: { id: f.sessionId } })
    assert.equal(linkDuringRun2.state, 'working')
    assert.equal(linkDuringRun2.waitingKind, null)
    assert.equal(await f.wakes(), wakesBeforeRun2Poll)

    // dev_thread_read during the active turn also preserves working/null rather than false waiting/pending.
    await runDevThread('dev_thread_read', { sessionId: f.sessionId, limit: 10 }, f.ctx, f.connect, f.routes)
    const linkAfterActiveRead = await f.prisma.devThreadLink.findUniqueOrThrow({ where: { id: f.sessionId } })
    assert.equal(linkAfterActiveRead.state, 'working')
    assert.equal(linkAfterActiveRead.waitingKind, null)

    // Mid-run approval on active run2 alongside the stale run1 question: stays waiting with owner notice,
    // then once resolved in T3 the fenced poller closes the protected: row and returns link to working/null
    // so run2 is not wedged and still wakes cleanly upon completion.
    await f.prisma.approvalRequest.updateMany({
      where: { agentId: seed.agentId, action: APPROVAL_ACTIONS.ticketCodingDecision, status: 'pending' },
      data: { status: 'expired' },
    })
    const approvalItemId = 'approval-' + randomUUID()
    f.remote.protectedType = 'approval_request'
    f.remote.protectedItem = approvalItemId
    const wakesBeforeMidRunApproval = await f.wakes()
    await f.check()
    const linkDuringApproval = await f.prisma.devThreadLink.findUniqueOrThrow({ where: { id: f.sessionId } })
    assert.equal(linkDuringApproval.state, 'waiting')
    assert.equal(linkDuringApproval.waitingKind, 'approval')
    const protectedOpen = (await f.query()).find(row => row.key === 'protected:' + approvalItemId)
    assert.equal(protectedOpen?.status, 'human')
    assert.equal(await f.wakes(), wakesBeforeMidRunApproval + 1)

    // Approval resolves in T3 (pendingCount drops back to 1 for oldReqId only): fenced poller closes
    // protected: row and restores working/null without an extra wake.
    f.remote.protectedItem = null
    const wakesAfterApprovalNotice = await f.wakes()
    await f.check()
    const linkAfterApprovalResolved = await f.prisma.devThreadLink.findUniqueOrThrow({ where: { id: f.sessionId } })
    assert.equal(linkAfterApprovalResolved.state, 'working')
    assert.equal(linkAfterApprovalResolved.waitingKind, null)
    const protectedClosed = (await f.query()).find(row => row.key === 'protected:' + approvalItemId)
    assert.equal(protectedClosed?.status, 'closed')
    assert.equal(await f.wakes(), wakesAfterApprovalNotice)

    // 3. run2 finishes (status=completed, activeRunId=null), but T3 still reports pendingRequestCount=1
    //    and lists only oldReqId from run1.
    f.finish('completed')
    const wakesBeforeFinish = await f.wakes()
    await f.check()

    const linkAfter = await f.prisma.devThreadLink.findUniqueOrThrow({ where: { id: f.sessionId } })
    const writerAfter = await readWriter(f.prisma, f.sessionId)
    const wakeRowAfter = await readLastWake()
    assert.ok(writerAfter)
    assert.equal(linkAfter.state, 'idle')
    assert.equal(linkAfter.waitingKind, null)
    assert.equal(wakeRowAfter.lastWake, run2)
    assert.equal((wakeRowAfter.observed as { runId?: string } | null)?.runId, run2)
    assert.equal(await f.wakes(), wakesBeforeFinish + 1)

    // Re-polling the same completed turn stays idle and does not duplicate the wake.
    await f.check()
    assert.equal(await f.wakes(), wakesBeforeFinish + 1)
    const linkRepoll = await f.prisma.devThreadLink.findUniqueOrThrow({ where: { id: f.sessionId } })
    assert.equal(linkRepoll.state, 'idle')
    assert.equal(linkRepoll.waitingKind, null)

    // M1: dev_thread_read keeps link idle/null instead of restoring waiting/pending.
    await runDevThread('dev_thread_read', { sessionId: f.sessionId, limit: 10 }, f.ctx, f.connect, f.routes)
    const linkAfterRead = await f.prisma.devThreadLink.findUniqueOrThrow({ where: { id: f.sessionId } })
    assert.equal(linkAfterRead.state, 'idle')
    assert.equal(linkAfterRead.waitingKind, null)

    // Helper clears pendingRequestCount for busy checks and H5 workflow evidence on the completed turn.
    const { client } = await f.connect()
    const page = await client.read(writerAfter.sessionId!, { limit: 10 }, 50)
    assert.equal(page.thread.pendingRequestCount, 1)
    assert.equal(t3TurnBusy(page.thread), true)
    const cleared = await clearProvenStalePending(f.prisma, client, writerAfter, page.thread, page.items)
    assert.equal(cleared.pendingRequestCount, 0)
    assert.equal(t3TurnBusy(cleared), false)
    const unitWriter = { ...writerAfter, workUnitId: randomUUID() }
    await recordThreadEvidence(f.prisma, unitWriter, page)
    assert.equal(((await readLastWake()).observed as { status?: string } | null)?.status, 'running')
    await recordThreadEvidence(f.prisma, unitWriter, { ...page, thread: cleared })
    assert.equal(((await readLastWake()).observed as { status?: string } | null)?.status, 'completed')

    // H1: Answered questions ('delivered' status from a prior run) also clear cleanly.
    await f.prisma.devTicketCoordination.update({ where: { id: qRow.id }, data: { status: 'delivered' } })
    const clearedDelivered = await clearProvenStalePending(f.prisma, client, writerAfter, page.thread, page.items)
    assert.equal(clearedDelivered.pendingRequestCount, 0)
    await f.prisma.devTicketCoordination.update({ where: { id: qRow.id }, data: { status: 'closed' } })

    // H4: Coordinated session model deferral and queued instruction delivery succeed with a stale prior-run question.
    const c = await coordinationFixture(ctx, seed, 'backend')
    const cSession = (await c.query()).find(row => row.kind === 'session')!
    const cRun1 = randomUUID()
    const cRun2 = randomUUID()
    const cQuestion = 'Prior coordinated run question'
    const cReqId = c.questionKey(cQuestion)
    await c.prisma.devTicketCoordination.update({ where: { id: cSession.id }, data: { position: 2 } })
    await c.prisma.devTicketCoordination.create({
      data: {
        writerId: c.sessionId, workId: c.work.id, organizationId: seed.organizationId, teamId: seed.teamId,
        projectId: seed.projectId, generation: 0, coordinatorRunId: cSession.coordinatorRunId,
        key: 'question:' + cReqId, kind: 'question', status: 'closed', verdict: 'unknown',
        requestId: cReqId, runId: cRun1,
      },
    })
    await c.prisma.devTicketWriter.update({ where: { id: c.sessionId }, data: { lastRunId: cRun2 } })
    c.remote.latest = cRun2
    c.remote.active = false
    c.remote.terminal = 'completed'
    c.remote.question = cQuestion
    c.remote.questionRunId = cRun1
    const cSelection = fixtureStart(seed, c.task.id, c.environmentId).modelSelection
    const deferred = await c.tool({
      action: 'model', requestKey: randomUUID(), selection: cSelection, reason: 'Switch model on next launch',
    })
    assert.equal((deferred as { status?: string }).status, 'deferred_to_next_launch')
    c.ctx.consumedSources = createConsumedSourceSink()
    await c.send('Deliver queued follow-up despite stale prior-run question.')
    await c.check()
    assert.equal(c.messages.size, 1)

    // 4. Negative security cases: every unverified or live pending request must fail closed.
    const baseThread = { ...page.thread, pendingRequestCount: 1 }
    const bindRead = client.read.bind(client)

    // 4a. Extra non-question pending request (approval/secret alongside stale question): count 2 vs 1 listed.
    assert.equal(await readProvenStalePendingIds(f.prisma, client, writerAfter,
      { ...baseThread, pendingRequestCount: 2 }), null)

    // 4b. Unlisted / unseen request ID (new question not closed/delivered on an earlier run).
    const unseenClient = { pendingQuestions: async () => ['runtime-request:unseen-' + randomUUID()], read: bindRead }
    assert.equal(await readProvenStalePendingIds(f.prisma, unseenClient, writerAfter, baseThread), null)

    // 4c. Pending question item present on the current run in items.
    assert.equal(await readProvenStalePendingIds(f.prisma, client, writerAfter, baseThread,
      [{ runId: run2, type: 'user_input_request', status: 'pending' }]), null)

    // 4d. Active run, waiting status, blockedOnThreadWait, or live pendingQuestionRequestIds must never clear.
    let listCalls = 0
    const spyClient = { pendingQuestions: async () => { listCalls++; return [oldReqId] }, read: bindRead }
    assert.equal(await readProvenStalePendingIds(f.prisma, spyClient, writerAfter,
      { ...baseThread, activeRunId: run2 }), null)
    assert.equal(await readProvenStalePendingIds(f.prisma, spyClient, writerAfter,
      { ...baseThread, status: 'waiting' }), null)
    assert.equal(await readProvenStalePendingIds(f.prisma, spyClient, writerAfter,
      { ...baseThread, blockedOnThreadWait: true }), null)
    assert.equal(await readProvenStalePendingIds(f.prisma, spyClient, writerAfter,
      { ...baseThread, pendingQuestionRequestIds: [oldReqId] }), null)
    assert.equal(listCalls, 0)

    // 4e. H2 post-list header re-read race: if a new run starts during pendingQuestions(), fail closed.
    const racingClient = {
      pendingQuestions: async () => [oldReqId],
      read: async () => ({ ...page, thread: { ...baseThread, activeRunId: 'run-raced', status: 'running' as const } }),
    }
    assert.equal(await readProvenStalePendingIds(f.prisma, racingClient, writerAfter, baseThread), null)

    // 4f. pendingQuestions or header re-read RPC error fails closed.
    const failingList = { pendingQuestions: async () => { throw new Error('T3 offline') }, read: bindRead }
    assert.equal(await readProvenStalePendingIds(f.prisma, failingList, writerAfter, baseThread), null)
    const failingRead = {
      pendingQuestions: async () => [oldReqId],
      read: async () => { throw new Error('T3 offline') },
    }
    assert.equal(await readProvenStalePendingIds(f.prisma, failingRead, writerAfter, baseThread), null)

    // 4g. Unadopted latestRunId fails closed.
    assert.equal(await readProvenStalePendingIds(f.prisma, client, writerAfter,
      { ...baseThread, latestRunId: 'other-run' }), null)

    // 4h. Open protected approval/secret row on the current run fails closed.
    const protectedRow = await f.prisma.devTicketCoordination.create({
      data: {
        writerId: writerAfter.id,
        workId: writerAfter.workId,
        organizationId: writerAfter.organizationId,
        teamId: writerAfter.teamId,
        projectId: writerAfter.projectId,
        generation: writerAfter.generation,
        coordinatorRunId: qRow.coordinatorRunId,
        key: 'protected:item-' + randomUUID(),
        kind: 'question',
        status: 'human',
        verdict: 'approval',
        runId: run2,
      },
    })
    assert.equal(await readProvenStalePendingIds(f.prisma, client, writerAfter, baseThread), null)
    await f.prisma.devTicketCoordination.delete({ where: { id: protectedRow.id } })

    // 4i. Live poll stays waiting/busy when an approval/secret coexists (pendingCount=2 while only oldReqId listed).
    f.ctx.consumedSources = createConsumedSourceSink()
    await f.send('Verify with an approval present.')
    const run3 = f.remote.latest!
    f.finish('completed')
    f.remote.pendingCount = 2
    const wakesBeforeApproval = await f.wakes()
    await f.check()
    const linkBlocked = await f.prisma.devThreadLink.findUniqueOrThrow({ where: { id: f.sessionId } })
    const wakeRowBlocked = await readLastWake()
    assert.equal(linkBlocked.state, 'waiting')
    assert.equal(linkBlocked.waitingKind, 'pending')
    assert.equal(wakeRowBlocked.lastWake, run2)
    assert.notEqual(wakeRowBlocked.lastWake, run3)
    assert.equal(await f.wakes(), wakesBeforeApproval)

    // 5. Active-run allowActiveRun security guards: clears only proven stale prior-run questions;
    //    default callers stay terminal-only; extra approvals, waiting status, or mid-poll races fail closed.
    const activeThread = { ...baseThread, status: 'running' as const, activeRunId: run2, latestRunId: run2 }
    const activeClient = {
      pendingQuestions: async () => [oldReqId],
      read: async () => ({ ...page, thread: activeThread }),
    }
    assert.equal(await readProvenStalePendingIds(f.prisma, activeClient, writerAfter, activeThread), null)
    assert.deepEqual(
      await readProvenStalePendingIds(f.prisma, activeClient, writerAfter, activeThread, undefined,
        { allowActiveRun: true }),
      [oldReqId],
    )
    // Extra real approval/secret on the active run (count=2 vs 1 stale question) fails closed.
    assert.equal(await readProvenStalePendingIds(f.prisma, activeClient, writerAfter,
      { ...activeThread, pendingRequestCount: 2 }, undefined, { allowActiveRun: true }), null)
    // Waiting status, archived active thread, or current-run pending item fails closed even with allowActiveRun.
    assert.equal(await readProvenStalePendingIds(f.prisma, activeClient, writerAfter,
      { ...activeThread, status: 'waiting' }, undefined, { allowActiveRun: true }), null)
    assert.equal(await readProvenStalePendingIds(f.prisma, activeClient, writerAfter,
      { ...activeThread, archived: true }, undefined, { allowActiveRun: true }), null)
    assert.equal(await readProvenStalePendingIds(f.prisma, activeClient, writerAfter, activeThread,
      [{ runId: run2, type: 'approval_request', status: 'pending' }], { allowActiveRun: true }), null)
    // Mid-poll race where a real request raises pendingRequestCount during listing fails closed.
    const activeRaceClient = {
      pendingQuestions: async () => [oldReqId],
      read: async () => ({ ...page, thread: { ...activeThread, pendingRequestCount: 2 } }),
    }
    assert.equal(await readProvenStalePendingIds(f.prisma, activeRaceClient, writerAfter, activeThread,
      undefined, { allowActiveRun: true }), null)
  })
}
