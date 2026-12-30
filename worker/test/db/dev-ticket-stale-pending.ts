import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { it } from 'node:test'
import { createConsumedSourceSink } from '@nessie/runtime/consumed-source-sink'
import { t3TurnBusy } from '@nessie/mcp-manage'
import { readWriter } from '../../src/run/dev-ticket-writer.js'
import {
  clearProvenStalePending,
  readProvenStalePendingIds,
} from '../../src/run/dev-ticket-stale-pending.js'
import { coordinationFixture, type Parent } from './dev-ticket-coordination-fixture.js'
import type { TicketWorkSeed } from './ticket-work-fixture.js'

export function registerStalePendingTests(fixture: () => { ctx: Parent; seed: TicketWorkSeed }) {
  it('wakes completed turns and clears busy fences only for proven stale prior-run questions', async () => {
    const { ctx, seed } = fixture()
    const f = await coordinationFixture(ctx, seed, 'ordinary')
    const run1 = f.remote.latest!
    const oldQuestion = 'How should legacy calculation rates behave without a pilot flag?'
    const oldReqId = f.questionKey(oldQuestion)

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

    // While run2 is still active, check() closes run1's question row, but stays busy (no finish wake).
    const wakesBeforeRun2Poll = await f.wakes()
    await f.check()
    const closedRow = (await f.query()).find(row => row.id === qRow.id)
    assert.equal(closedRow?.status, 'closed')
    assert.equal(await f.wakes(), wakesBeforeRun2Poll)

    // 3. run2 finishes (status=completed, activeRunId=null), but T3 still reports pendingRequestCount=1
    //    and lists only oldReqId from run1.
    f.finish('completed')
    const wakesBeforeFinish = await f.wakes()
    await f.check()

    const linkAfter = await f.prisma.devThreadLink.findUniqueOrThrow({ where: { id: f.sessionId } })
    const writerAfter = await readWriter(f.prisma, f.sessionId)
    assert.ok(writerAfter)
    assert.equal(linkAfter.state, 'idle')
    assert.equal(linkAfter.waitingKind, null)
    assert.equal(writerAfter.lastWake, run2)
    assert.equal(await f.wakes(), wakesBeforeFinish + 1)

    // Re-polling the same completed turn stays idle and does not duplicate the wake.
    await f.check()
    assert.equal(await f.wakes(), wakesBeforeFinish + 1)
    const linkRepoll = await f.prisma.devThreadLink.findUniqueOrThrow({ where: { id: f.sessionId } })
    assert.equal(linkRepoll.state, 'idle')
    assert.equal(linkRepoll.waitingKind, null)

    // Helper clears pendingRequestCount for busy checks on the completed turn.
    const { client } = await f.connect()
    const page = await client.read(writerAfter.sessionId!, { limit: 10 }, 50)
    assert.equal(page.thread.pendingRequestCount, 1)
    assert.equal(t3TurnBusy(page.thread), true)
    const cleared = await clearProvenStalePending(f.prisma, client, writerAfter, page.thread, page.items)
    assert.equal(cleared.pendingRequestCount, 0)
    assert.equal(t3TurnBusy(cleared), false)

    // 4. Negative security cases: every unverified or live pending request must fail closed.
    const baseThread = { ...page.thread, pendingRequestCount: 1 }

    // 4a. Extra non-question pending request (e.g. approval/secret alongside stale question): count 2 vs 1 listed.
    assert.equal(await readProvenStalePendingIds(f.prisma, client, writerAfter,
      { ...baseThread, pendingRequestCount: 2 }), null)

    // 4b. Unlisted / unseen request ID (e.g. new question on run2 not closed on an earlier run).
    const unseenClient = { pendingQuestions: async () => ['runtime-request:unseen-' + randomUUID()] }
    assert.equal(await readProvenStalePendingIds(f.prisma, unseenClient, writerAfter, baseThread), null)

    // 4c. Pending question item present on the current run in items.
    assert.equal(await readProvenStalePendingIds(f.prisma, client, writerAfter, baseThread,
      [{ runId: run2, type: 'user_input_request', status: 'pending' }]), null)

    // 4d. Active run, waiting status, or blockedOnThreadWait must never clear (and never call pendingQuestions).
    let listCalls = 0
    const spyClient = { pendingQuestions: async () => { listCalls++; return [oldReqId] } }
    assert.equal(await readProvenStalePendingIds(f.prisma, spyClient, writerAfter,
      { ...baseThread, activeRunId: run2 }), null)
    assert.equal(await readProvenStalePendingIds(f.prisma, spyClient, writerAfter,
      { ...baseThread, status: 'waiting' }), null)
    assert.equal(await readProvenStalePendingIds(f.prisma, spyClient, writerAfter,
      { ...baseThread, blockedOnThreadWait: true }), null)
    assert.equal(listCalls, 0)

    // 4e. pendingQuestions RPC error fails closed.
    const failingClient = { pendingQuestions: async () => { throw new Error('T3 offline') } }
    assert.equal(await readProvenStalePendingIds(f.prisma, failingClient, writerAfter, baseThread), null)

    // 4f. Unadopted latestRunId fails closed.
    assert.equal(await readProvenStalePendingIds(f.prisma, client, writerAfter,
      { ...baseThread, latestRunId: 'other-run' }), null)

    // 4g. Open protected approval/secret row on the current run fails closed.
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

    // 4h. Live poll stays waiting/busy when an approval/secret coexists (pendingCount=2 while only oldReqId listed).
    f.ctx.consumedSources = createConsumedSourceSink()
    await f.send('Verify with an approval present.')
    const run3 = f.remote.latest!
    f.finish('completed')
    f.remote.pendingCount = 2
    const wakesBeforeApproval = await f.wakes()
    await f.check()
    const linkBlocked = await f.prisma.devThreadLink.findUniqueOrThrow({ where: { id: f.sessionId } })
    const writerBlocked = await readWriter(f.prisma, f.sessionId)
    assert.equal(linkBlocked.state, 'waiting')
    assert.equal(linkBlocked.waitingKind, 'pending')
    assert.equal(writerBlocked?.lastWake, run2)
    assert.notEqual(writerBlocked?.lastWake, run3)
    assert.equal(await f.wakes(), wakesBeforeApproval)
  })
}
