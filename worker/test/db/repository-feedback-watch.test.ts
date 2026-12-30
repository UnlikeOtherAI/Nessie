import assert from 'node:assert/strict'
import { test } from 'node:test'
import { t3TurnBusy } from '@nessie/mcp-manage'
import { writerPullRequestUrl } from '../../src/run/repository-feedback-changes.js'
import { OTHER_HEAD } from './repository-feedback-host-fixture.js'
import { feedbackRoutingFixture } from './repository-feedback-routing-fixture.js'

const cases = (['github', 'forgejo'] as const).flatMap(provider =>
  ['direct', 'lost reply'].map(delivery => ({ provider, delivery })))

for (const { provider, delivery } of cases) {
  test(`${provider} routes changed-head feedback past only the writer's own PR watch (${delivery})`,
    { skip: !process.env.DATABASE_URL }, async t => {
      const { db, writer, host, transport, sweep, notices, attempts, makeClient, interruptions } =
        await feedbackRoutingFixture(t, provider)
      const audience = { basis: [{ scopeType: 'project', scopeId: writer.projectId }],
        delegationIds: [], privateSources: [] }
      await db.devTicketTurn.create({ data: { writerId: writer.id, requestKey: writer.requestKey,
        runId: 'initial', digest: 'fixture', receipt: { audience, launch: true } } })
      await sweep()
      assert.equal(notices.length, 0)
      const { host: hostname, repository } = writer.intent.repository
      const repo = (hostname + '/' + repository).toLowerCase()
      const pull = { host: hostname, repository, number: 12, url: writerPullRequestUrl(writer),
        state: 'open', watching: true }
      const monitor = { kind: 'monitor', taskId: 'pull-request-watch:' + repo + '#12', awaited: true }
      const watch = { pendingBackgroundTasks: [monitor], openPullRequestCount: 1, pullRequests: [pull] }
      const turn = { runId: 'initial', status: 'completed', startedAt: new Date().toISOString(),
        providerInstanceId: 'codex', model: 'fixture' }
      const wakes = () => db.agentTriggerDelivery.count({ where: {
        source: 'repository-feedback', dedupeKey: { startsWith: 'feedback-wake:' },
        payload: { path: ['devThreadLinkId'], equals: writer.id }, status: 'delivered',
      } })
      host.state.pull.head.sha = OTHER_HEAD
      host.state.check = 'failure'
      // Neither a held queue entry nor a silent run has to replace the shell's latest or active run.
      for (const state of ['completed', 'idle', 'waiting']) {
        transport.status = state
        transport.watch = state === 'waiting' ? watch : undefined
        for (const pending of [
          { ...turn, runId: 'queued-2', status: 'queued', startedAt: null },
          { ...turn, runId: 'silent-2', status: 'running' },
        ]) {
          transport.recentRuns = [turn, pending]
          await sweep()
          assert.equal(attempts.length, 0)
          assert.equal(await wakes(), 0)
        }
      }
      transport.status = 'waiting'
      transport.watch = watch
      for (const runs of [[], [{ ...turn, status: 'waiting' }], [{ ...turn, runId: 'other' }], [turn, turn]]) {
        transport.recentRuns = runs
        await sweep()
        assert.equal(attempts.length, 0)
      }
      transport.recentRuns = [turn]
      const other = { ...pull, number: 13, url: pull.url.replace(/12$/, '13') }
      const otherWatch = { ...monitor, taskId: 'pull-request-watch:' + repo + '#13' }
      for (const change of [
        { pendingBackgroundTasks: [otherWatch], pullRequests: [other] },
        { pendingBackgroundTasks: [otherWatch] },
        { pendingBackgroundTasks: [monitor, { kind: 'command', taskId: 'install' }] },
        { pendingBackgroundTasks: [{ kind: 'monitor', taskId: monitor.taskId }] },
        { pendingBackgroundTasks: [{ ...monitor, runId: 'initial' }] },
        { pendingBackgroundTasks: [{ kind: 'monitor', taskId: 'test', runId: 'initial', awaited: true }] },
        { pendingBackgroundTasks: [{ kind: 'subagent', childThreadId: 'review', runId: 'initial' }] },
        { pendingBackgroundTasks: [{ ...monitor, awaited: false }] },
        { pullRequests: [{ ...pull, watching: false }] },
        { pullRequests: [{ ...pull, state: null }] },
        { openPullRequestCount: 2 }, { blockedOnThreadWait: true },
      ]) {
        transport.watch = { ...watch, ...change }
        await sweep()
        assert.equal(attempts.length, 0)
      }
      transport.watch = watch
      transport.questions = 1
      await sweep()
      transport.questions = 0
      assert.equal(await wakes(), 0)
      assert.equal(attempts.length, 0)
      const page = await makeClient().read(writer.sessionId!, { limit: 1 })
      assert.equal(page.thread.solePullWatch, true)
      assert.equal(t3TurnBusy(page.thread), true)
      assert.ok(!JSON.stringify(page).includes(monitor.taskId))

      if (delivery === 'lost reply') transport.loss = 'accepted'
      await sweep()
      assert.equal(await wakes(), 1)
      assert.equal(notices.length, 1)
      transport.recentRuns = undefined
      await sweep()
      await sweep()
      assert.equal(await wakes(), 1)
      assert.equal(attempts.length, 1)
      const sent = await db.devTicketTurn.findMany({ where: { writerId: writer.id, runId: 'feedback-1' } })
      assert.equal(sent.length, 1)
      const receipt = sent[0]!.receipt
      assert.ok(receipt && typeof receipt === 'object' && !Array.isArray(receipt))
      assert.equal(receipt.repositoryFeedback, true)
      assert.deepEqual(receipt.audience, delivery === 'direct' ? audience : undefined)
      assert.equal(transport.settled, false)
      assert.deepEqual(interruptions, [])
    })
}

test('snoozed sessions park feedback while expired or unsnoozed sessions resume and Actions preserves lastChecks',
  { skip: !process.env.DATABASE_URL }, async t => {
    const { db, work, writer, host, sweep, notices } = await feedbackRoutingFixture(t, 'github')
    host.state.checkRunsReadFails = true
    await sweep()
    assert.equal(notices.length, 0)
    const initialWork = await db.agentTicketWork.findUniqueOrThrow({ where: { id: work.id } })
    assert.deepEqual(initialWork.lastChecks, { passed: 2, failed: 0, pending: 0 })

    // Active snooze suppresses automatic feedback turns until snooze expires or is cleared.
    const futureSnooze = new Date(Date.now() + 3_600_000).toISOString()
    await db.devThreadLink.update({
      where: { id: writer.id },
      data: { organizeState: { snoozedUntil: futureSnooze, snoozed: true } },
    })
    host.state.comment = 'Feedback while snoozed'
    await sweep()
    assert.equal(notices.length, 0)

    // Expired snooze fails open and resumes feedback delivery.
    await db.devThreadLink.update({
      where: { id: writer.id },
      data: { organizeState: { snoozedUntil: new Date(Date.now() - 60_000).toISOString(), snoozed: true } },
    })
    await sweep()
    assert.equal(notices.length, 1)

    // Future snoozedUntil with snoozed:false also fails open.
    await db.devThreadLink.update({
      where: { id: writer.id },
      data: { organizeState: { snoozedUntil: futureSnooze, snoozed: false } },
    })
    host.state.comment = 'Feedback after unsnooze'
    await sweep()
    assert.equal(notices.length, 2)
  })

test('PR feedback delivers behind unstarted cancelled runs when the recorded turn completed and stays blocked otherwise',
  { skip: !process.env.DATABASE_URL }, async t => {
    const { db, writer, transport, host, notices, sweep } = await feedbackRoutingFixture(t, 'github')
    await sweep()
    const at = new Date().toISOString()
    transport.status = 'cancelled'
    transport.latestRunId = 'cancelled-2'
    host.state.comment = 'Please rebase onto main'

    // A cancelled run that actually started keeps feedback blocked.
    transport.recentRuns = [
      { runId: 'cancelled-2', status: 'cancelled', startedAt: at, providerInstanceId: 'codex', model: 'fixture' },
      { runId: 'initial', status: 'completed', startedAt: at, providerInstanceId: 'codex', model: 'fixture' },
    ]
    await sweep()
    assert.equal(notices.length, 0)

    // An unstarted cancelled tail behind a failed recorded turn stays blocked, even with a completed header.
    transport.status = 'completed'
    transport.recentRuns = [
      { runId: 'cancelled-2', status: 'cancelled', startedAt: null, providerInstanceId: 'codex', model: 'fixture' },
      { runId: 'cancelled-1', status: 'cancelled', startedAt: null, providerInstanceId: 'codex', model: 'fixture' },
      { runId: 'initial', status: 'failed', startedAt: at, providerInstanceId: 'codex', model: 'fixture' },
    ]
    await sweep()
    assert.equal(notices.length, 0)
    transport.status = 'cancelled'

    // A coordinated session stays blocked behind an unstarted cancelled tail.
    const coord = await db.devTicketCoordination.create({ data: {
      organizationId: writer.organizationId, teamId: writer.teamId, projectId: writer.projectId,
      workId: writer.workId, writerId: writer.id, generation: writer.generation,
      coordinatorRunId: (await db.devThreadLink.findUniqueOrThrow({ where: { id: writer.id } })).runId,
      key: 'session', kind: 'session', status: 'open',
    } })
    transport.recentRuns = [
      { runId: 'cancelled-2', status: 'cancelled', startedAt: null, providerInstanceId: 'codex', model: 'fixture' },
      { runId: 'cancelled-1', status: 'cancelled', startedAt: null, providerInstanceId: 'codex', model: 'fixture' },
      { runId: 'initial', status: 'completed', startedAt: at, providerInstanceId: 'codex', model: 'fixture' },
    ]
    await sweep()
    assert.equal(notices.length, 0)
    await db.devTicketCoordination.delete({ where: { id: coord.id } })

    // An unstarted cancelled tail behind a completed recorded turn delivers and advances lastRunId.
    transport.beforeAccept = async () => {
      transport.latestRunId = undefined
      transport.recentRuns = undefined
      transport.status = 'completed'
    }
    await sweep()
    assert.equal(notices.length, 1)
    assert.equal((await db.devTicketWriter.findUniqueOrThrow({ where: { id: writer.id } })).lastRunId, 'feedback-1')
  })
