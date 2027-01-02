import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { it } from 'node:test'
import { DevT3Client, DevT3Error, DevT3Refusal } from '@nessie/mcp-manage'
import { exchangeTicketWatch } from '@nessie/executor-manage'
import { checkDevThreadRequest, claimDevThreadChecks } from '../../src/control/dev-thread-requests.js'
import { createTicketPullInspector } from '../../src/control/dev-thread-wake.js'
import { ticketLaunchGrants } from '../../src/run/dev-ticket-workspace.js'
import { localFixtureAdmission } from '../../test-harness/local-human-authority.js'
import { coordinationFixture, ring, type Parent } from './dev-ticket-coordination-fixture.js'
import { withPausedGoal } from './dev-ticket-move-guards.js'
import type { TicketWorkSeed } from './ticket-work-fixture.js'

export function registerTriggerCoverageTests(fixture: () => { ctx: Parent; seed: TicketWorkSeed }) {
  it('triggers CTO via t3_request on scope, spend, unknown, and secret requests without exposing hidden text', async t => {
    const { ctx, seed } = fixture()
    for (const kind of ['scope', 'spend', 'unknown', 'secret'] as const) {
      const f = await coordinationFixture(ctx, seed, 'ordinary')
      t.after(async () => {
        await f.prisma.approvalRequest.updateMany({ where: { taskId: f.task.id, status: 'pending' },
          data: { status: 'expired' } })
      })
      const before = await f.wakes()
      const hidden = `TOP_SECRET_TEXT_${kind}_${randomUUID()}`
      if (kind === 'secret') {
        f.remote.protectedItem = randomUUID()
        f.remote.protectedType = 'secret_request'
      } else {
        f.remote.question = hidden
        f.remote.classification = kind
      }
      await f.check()
      await f.check()
      assert.equal(await f.wakes(), before + 1, `${kind} must trigger CTO exactly once`)
      const notice = f.wakeNotices.at(-1)!
      assert.ok(!notice.includes(hidden), `${kind} wake must never expose question text`)
      assert.ok(!notice.includes('protected prompt text'), `${kind} wake must never expose secret text`)
      assert.equal(f.sentAnswers.size, 0)
    }
  })

  it('triggers CTO when a T3 session crashes or stops with pendingRequestCount > 0 or drops out of recentRuns', async () => {
    const { ctx, seed } = fixture()
    const f = await coordinationFixture(ctx, seed, 'ordinary')
    const before = await f.wakes()
    f.remote.protectedItem = randomUUID()
    f.remote.protectedType = 'approval_request'
    f.finish('failed')
    await f.check()
    await f.check()
    assert.equal(await f.wakes(), before + 1, 'failed stop with pendingRequestCount > 0 must wake CTO once')
    assert.match(f.wakeNotices.at(-1)!, /stopped with requests still pending|failed/i)

    // Unreleased writer whose coordination was stopped still triggers CTO when the turn finishes
    // OR when a pending question/approval arrives (must never throw in ensureQuestionQueue or double-wake).
    const f2 = await coordinationFixture(ctx, seed, 'ordinary')
    await f2.prisma.devTicketCoordination.create({
      data: {
        organizationId: seed.organizationId, teamId: seed.teamId, projectId: seed.projectId,
        workId: f2.work.id, writerId: f2.sessionId, generation: 0,
        coordinatorRunId: f2.ctx.run.id, key: 'session', kind: 'questions', status: 'stopped',
      },
    })
    const before2 = await f2.wakes()
    const hiddenStoppedQ = `HIDDEN_STOPPED_Q_${randomUUID()}`
    f2.remote.question = hiddenStoppedQ
    f2.remote.position = 1
    await f2.check()
    // Second poll after pollPosition advanced must not emit a duplicate pending-request wake.
    await f2.check()
    assert.equal(await f2.wakes(), before2 + 1, 'stopped coordination with pending question must wake CTO once')
    assert.ok(!f2.wakeNotices.at(-1)!.includes(hiddenStoppedQ))
    f2.remote.question = null
    f2.finish('interrupted')
    await f2.check()
    assert.equal(await f2.wakes(), before2 + 2, 'stopped coordination must not suppress terminal stop trigger')
  })

  it('keeps human routing and private cards on a paused Goal even in mixed batches, then wakes CTO once resumed', async t => {
    const { ctx, seed } = fixture()
    const f = await coordinationFixture(ctx, seed, 'ordinary')
    t.after(async () => {
      await f.prisma.approvalRequest.updateMany({ where: { taskId: f.task.id, status: 'pending' },
        data: { status: 'expired' } })
    })
    const before = await f.wakes()
    f.remote.question = 'Should we change the billing scope?'
    f.remote.classification = 'scope'
    // Mixed batch: scope question + child approval on a paused Goal forces wake refusal/throw.
    f.remote.child = true
    await withPausedGoal(f.prisma, f.work.id, async () => {
      await assert.rejects(f.check(localFixtureAdmission(f.prisma), true), /changed during T3 notification/)
      assert.equal(await f.wakes(), before, 'paused Goal suppresses mixed agent wake')
      const item = (await f.query()).find(row => row.verdict === 'scope')
      assert.equal(item?.status, 'human', 'human routing commits independently of mixed wake refusal')
      assert.ok(item?.approvalId, 'private human decision card must still be created while Goal is paused')
    })
    f.remote.child = false
    await f.check()
    await f.check()
    assert.equal(await f.wakes(), before + 1, 'resumed Goal wakes CTO once for the pending human-routed question')
  })

  it('answers engineering questions on a waiting turn (activeRunId null) end-to-end', async () => {
    const { ctx, seed } = fixture()
    const f = await coordinationFixture(ctx, seed, 'ordinary')
    const before = await f.wakes()
    const question = 'Use the linux runner for the e2e shard?'
    f.remote.question = question
    f.remote.classification = 'engineering'
    f.remote.active = false
    f.remote.terminal = 'waiting'
    await f.check()
    assert.equal(await f.wakes(), before + 1, 'waiting turn with engineering question wakes CTO')
    const item = (await f.query()).find(row => row.requestId === f.questionKey(question))
    assert.equal(item?.status, 'open')
    assert.equal(item?.verdict, 'engineering')
    await f.tool({ action: 'question', itemId: item!.id })
    await f.tool({ action: 'decide', itemId: item!.id, answers: { q: 'Yes, run on linux.' } })
    await f.check()
    assert.deepEqual([...f.sentAnswers], [f.questionKey(question)], 'decide + delivery succeeds on waiting turn')
  })

  it('keeps loss wakes strictly wake-only, re-wakes on a later outage after recovery, and guards pendingTurn hints', async () => {
    const { ctx, seed } = fixture()
    const f = await coordinationFixture(ctx, seed, 'ordinary')
    const env = await f.prisma.devEnvironment.findUniqueOrThrow({ where: { id: f.environmentId } })
    const candidate = { id: f.sessionId, workId: f.work.id, instanceId: env.instanceId!, triggerId: seed.triggerId }
    let wakes = 0
    const notices: string[] = []
    const seam = {
      startTicketWork: async () => assert.fail('must not start'),
      wakeTicketWork: async (_tx: unknown, input: { workId: string; event: unknown }) => {
        wakes++
        notices.push(JSON.stringify(input.event))
        return { outcome: 'woken' as const, workId: input.workId }
      },
    }
    const call = (connect: Parameters<typeof checkDevThreadRequest>[4]) =>
      checkDevThreadRequest(f.prisma, candidate, ctx.mcpSecrets!.resolver, seam, connect, f.routes,
        { ring }, createTicketPullInspector())

    // 1. credential_changed wakes immediately and clears a pending requestHintAt.
    await f.prisma.devThreadLink.update({ where: { id: f.sessionId }, data: { requestHintAt: new Date() } })
    await call(async () => ({ client: (await f.connect()).client, credentialDigest: 'rotated-cred' }))
    assert.equal(wakes, 1)
    assert.match(notices.at(-1)!, /credential_changed/)
    const afterCred = await f.prisma.devThreadLink.findUniqueOrThrow({ where: { id: f.sessionId } })
    assert.equal(afterCred.requestHintAt, null, 'handled credential_changed clears requestHintAt')
    assert.notEqual(afterCred.state, 'unknown', 'loss wake must not mutate link state')

    // 2. thread_not_found wakes immediately WITHOUT overwriting devThreadLink state or lastCheckedAt.
    const beforeMissing = await f.prisma.devThreadLink.findUniqueOrThrow({ where: { id: f.sessionId } })
    const missingClient = new DevT3Client(async () => ({
      isError: true, content: [], structuredContent: { code: 'thread_not_found', message: 'gone' },
    }), async () => {})
    await assert.rejects(call(async () => ({ client: missingClient, credentialDigest: 'first' })),
      err => err instanceof DevT3Refusal && err.code === 'thread_not_found')
    assert.equal(wakes, 2)
    assert.match(notices.at(-1)!, /thread_not_found/)
    const afterMissing = await f.prisma.devThreadLink.findUniqueOrThrow({ where: { id: f.sessionId } })
    assert.equal(afterMissing.state, beforeMissing.state, 'single thread_not_found must not mark link closed')
    assert.equal(afterMissing.lastCheckedAt?.getTime() ?? null, beforeMissing.lastCheckedAt?.getTime() ?? null)

    // 3. signed_out wakes immediately and stays deduplicated even if an API Dev refresh bumps lastCheckedAt.
    await assert.rejects(call(async () => { throw new DevT3Error('signed_out') }),
      err => err instanceof DevT3Error && err.state === 'signed_out')
    assert.equal(wakes, 3)
    assert.match(notices.at(-1)!, /signed_out/)
    await f.prisma.devThreadLink.update({ where: { id: f.sessionId },
      data: { lastCheckedAt: new Date(Date.now() + 60_000), updatedAt: afterMissing.updatedAt } })
    await assert.rejects(call(async () => { throw new DevT3Error('signed_out') }),
      err => err instanceof DevT3Error && err.state === 'signed_out')
    assert.equal(wakes, 3, 'API lastCheckedAt refresh during outage must not mint a new wake episode')

    // 4. DB-backed unreachable & invalid_response require 3 consecutive failures across replicas,
    // survive concurrent requestCheckAt reclamation, deduplicate within one episode, and wake again after recovery.
    await call(f.connect)
    const unreachableFail = async () => { throw new DevT3Error('unreachable') }
    await assert.rejects(call(unreachableFail), err => err instanceof DevT3Error && err.state === 'unreachable')
    await assert.rejects(call(unreachableFail), err => err instanceof DevT3Error && err.state === 'unreachable')
    assert.equal(wakes, 3, 'below 3 consecutive failures must not wake')
    // Simulate another replica reclaiming request_check_at mid-timeout before failure #3 finishes.
    await assert.rejects(call(async () => {
      await f.prisma.$executeRaw`UPDATE dev_thread_links SET request_check_at = NOW() WHERE id = ${f.sessionId}::uuid`
      throw new DevT3Error('unreachable')
    }), err => err instanceof DevT3Error && err.state === 'unreachable')
    assert.equal(wakes, 4, '3rd failure wakes even after another replica bumped requestCheckAt')
    assert.match(notices.at(-1)!, /unreachable/)
    await assert.rejects(call(unreachableFail))
    assert.equal(wakes, 4, 'same outage episode deduplicates')
    // Healthy check clears dev_thread_loss_state -> new episode wakes again on a subsequent outage,
    // including alternating thresholded error kinds (unreachable + invalid_response) and post-read errors.
    await call(f.connect)
    await assert.rejects(call(async () => { throw new DevT3Error('unreachable') }))
    await assert.rejects(call(async () => { throw new DevT3Error('invalid_response') }))
    // 3rd failure thrown AFTER initial read (inside observeDevThread due to mismatched projectId).
    const mismatchClient = new DevT3Client(async () => ({
      isError: false, content: [], structuredContent: {
        thread: { threadId: beforeMissing.threadId!, projectId: 'other-project', title: 'Mismatch', status: 'running',
          archived: false, settled: false, pendingRequestCount: 0, latestRunId: f.remote.latest,
          activeRunId: f.remote.latest, providerInstanceId: 'codex', model: 'fixture', updatedAt: new Date().toISOString() },
        items: [], hasMore: false, nextPosition: 1,
      },
    }), async () => {})
    await assert.rejects(call(async () => ({ client: mismatchClient, credentialDigest: 'first' })))
    assert.equal(wakes, 5, 'alternating + post-read DevT3Error reaches threshold 3 and wakes CTO once')
    assert.match(notices.at(-1)!, /invalid_response/)
    // Further alternating thresholded errors within the same outage episode must not double-wake.
    await assert.rejects(call(unreachableFail))
    assert.equal(wakes, 5, 'alternating thresholded errors share one episode dedupe key')

    // 5. Read-time DevT3Error still records loss even if tryFollowHandoff throws a plain Error (H-1 / M-4).
    await call(f.connect)
    let readHandoffAttempts = 0
    const failReadClient = new DevT3Client(async () => { throw new DevT3Error('signed_out') }, async () => {})
    await assert.rejects(call(async () => {
      readHandoffAttempts++
      if (readHandoffAttempts > 1) throw new Error('handoff boom')
      return { client: failReadClient, credentialDigest: 'first' }
    }), err => err instanceof DevT3Error && err.state === 'signed_out')
    assert.ok(readHandoffAttempts >= 2, 'handoff attempt must have thrown during read failure')
    assert.equal(wakes, 6, 'read-time DevT3Error wakes CTO even when handoff throws a plain Error')
    assert.match(notices.at(-1)!, /signed_out/)

    // 6. Pending coordinated drain counts consecutive T3 failures and resets after a healthy T3 read (M-2).
    await call(f.connect)
    const coordSession = await f.prisma.devTicketCoordination.create({
      data: {
        organizationId: seed.organizationId, teamId: seed.teamId, projectId: seed.projectId,
        workId: f.work.id, writerId: f.sessionId, generation: 0,
        coordinatorRunId: f.ctx.run.id, key: 'session', kind: 'questions', status: 'open',
      },
    })
    const pendingItem = await f.prisma.devTicketCoordination.create({
      data: {
        organizationId: seed.organizationId, teamId: seed.teamId, projectId: seed.projectId,
        workId: f.work.id, writerId: f.sessionId, generation: 0,
        coordinatorRunId: f.ctx.run.id, key: 'instruction:m2', kind: 'instruction', status: 'ready',
        lineage: { basis: [{ scopeType: 'project', scopeId: seed.projectId }], privateSources: [], delegationIds: [] },
      },
    })
    await f.prisma.devTicketWriter.update({ where: { id: f.sessionId }, data: { pendingTurn: pendingItem.id } })
    const drainUnreachable = new DevT3Client(async () => { throw new DevT3Error('unreachable') }, async () => {})
    const drainFail = async () => ({ client: drainUnreachable, credentialDigest: 'first' })
    await assert.rejects(call(drainFail), err => err instanceof DevT3Error && err.state === 'unreachable')
    await assert.rejects(call(drainFail), err => err instanceof DevT3Error && err.state === 'unreachable')
    assert.equal(wakes, 6, 'two failed pendingTurn drains stay below threshold 3')
    // Healthy T3 read (returns unavailable/archived thread so drain returns early after reaching T3) clears count.
    const healthyDrainClient = new DevT3Client(async () => ({
      isError: false, content: [], structuredContent: {
        thread: { threadId: beforeMissing.threadId!, projectId: 'other-project', title: 'Healthy', status: 'running',
          archived: false, settled: false, pendingRequestCount: 0, latestRunId: f.remote.latest,
          activeRunId: f.remote.latest, providerInstanceId: 'codex', model: 'fixture',
          updatedAt: new Date().toISOString() },
        items: [], hasMore: false, nextPosition: 1,
      },
    }), async () => {})
    await call(async () => ({ client: healthyDrainClient, credentialDigest: 'first' }))
    await assert.rejects(call(drainFail))
    await assert.rejects(call(drainFail))
    assert.equal(wakes, 6, 'healthy pendingTurn drain cleared prior failure count so 2 new failures do not wake')
    await assert.rejects(call(drainFail))
    assert.equal(wakes, 7, '3 consecutive pendingTurn drain failures wake CTO once')
    assert.match(notices.at(-1)!, /unreachable/)
    await f.prisma.devTicketWriter.update({ where: { id: f.sessionId }, data: { pendingTurn: null } })
    await f.prisma.devTicketCoordination.deleteMany({ where: { id: { in: [pendingItem.id, coordSession.id] } } })

    // 7. A requestHintAt on an uncoordinated writer with pendingTurn must not bypass the pending_turn guard.
    await f.prisma.devTicketWriter.update({ where: { id: f.sessionId }, data: { pendingTurn: randomUUID() } })
    await f.prisma.devThreadLink.update({ where: { id: f.sessionId },
      data: { requestHintAt: new Date(), requestCheckAt: null } })
    const claimedWithPending = await claimDevThreadChecks(f.prisma, new Date(), f.work.id)
    assert.equal(claimedWithPending.filter(row => row.id === f.sessionId).length, 0,
      'requestHintAt must not claim an uncoordinated writer while pendingTurn is set')
    await f.prisma.devTicketWriter.update({ where: { id: f.sessionId }, data: { pendingTurn: null } })
  })

  it('wakes CTO on live withheld-turn questions for both ordinary queues and specialist session writers', async () => {
    const { ctx, seed } = fixture()
    const f = await coordinationFixture(ctx, seed, 'ordinary')
    f.remote.question = 'Initial visible engineering question?'
    f.remote.classification = 'engineering'
    await f.check()
    const before = await f.wakes()
    const runId = f.remote.latest!
    await f.prisma.$executeRaw`UPDATE dev_ticket_turns SET receipt = receipt - 'audience'
      WHERE writer_id = ${f.sessionId}::uuid AND run_id = ${runId} AND receipt ? 'audience'`
    f.remote.question = 'Secret withheld-turn question?'
    f.remote.position = 2
    // Honour afterPosition so poll 2 after pollPosition advances returns no items and must not double-wake.
    f.remote.historyPage = (_tid, args) =>
      typeof args.afterPosition === 'number' && args.afterPosition >= 2 ? { items: [] } : {}
    // Paused Goal: withheld-pending keys (including per-request IDs) are advisory so pollPosition commits cleanly,
    // and once the Goal resumes, the wake fires content-free and deduplicates on poll 2.
    await withPausedGoal(f.prisma, f.work.id, async () => {
      await f.check()
      assert.equal(await f.wakes(), before, 'paused Goal suppresses withheld-turn wake without rolling back')
      const link = await f.prisma.devThreadLink.findUniqueOrThrow({ where: { id: f.sessionId } })
      assert.equal(link.pollPosition, 2, 'paused Goal commits pollPosition cleanly for ordinary withheld turn')
    })
    await f.check()
    await f.check()
    assert.equal(await f.wakes(), before + 1, 'live withheld turn question wakes CTO once content-free')
    assert.doesNotMatch(f.wakeNotices.at(-1)!, /Secret withheld-turn/)

    // Specialist `session` writer on a withheld turn (e.g. repository feedback turn with no coordination row):
    // ticketTimeline drops all item activity so requestIds is empty; structural withheld-pending wake must still fire.
    const spec = await coordinationFixture(ctx, seed, 'backend')
    const beforeSpec = await spec.wakes()
    const feedbackRunId = randomUUID()
    spec.remote.latest = feedbackRunId
    spec.remote.active = true
    await spec.prisma.devTicketWriter.update({ where: { id: spec.sessionId }, data: { lastRunId: feedbackRunId } })
    spec.remote.question = 'Secret specialist feedback question?'
    await spec.check()
    await spec.check()
    assert.equal(await spec.wakes(), beforeSpec + 1, 'specialist withheld feedback turn wakes CTO once content-free')
    assert.doesNotMatch(spec.wakeNotices.at(-1)!, /Secret specialist feedback/)
  })

  it('keeps watching held tickets in exchangeTicketWatch so T3 questions and stops push immediately', async () => {
    const { ctx, seed } = fixture()
    const f = await coordinationFixture(ctx, seed, 'ordinary')
    const physical = randomUUID()
    const env = await f.prisma.devEnvironment.update({ where: { id: f.environmentId },
      data: { remoteEnvironmentId: physical } })
    await f.prisma.agentTicketWork.update({ where: { id: f.work.id },
      data: { deliveryReceipt: { hold: 'waiting_for_window' } } })
    const link = await f.prisma.devThreadLink.findUniqueOrThrow({ where: { id: f.sessionId } })
    const watch = await f.prisma.$transaction(tx =>
      exchangeTicketWatch(tx, env.machineId!, undefined, new Date(), ticketLaunchGrants))
    assert.deepEqual(watch, { environmentId: physical, threadIds: [link.threadId!] })
  })
}
