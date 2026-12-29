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

test('snoozed sessions and dependency-blocked tickets park feedback while GitHub Actions preserves lastChecks',
  { skip: !process.env.DATABASE_URL }, async t => {
    const { db, task, work, writer, host, sweep, notices } = await feedbackRoutingFixture(t, 'github')
    host.state.checkRunsReadFails = true
    await sweep()
    assert.equal(notices.length, 0)
    const initialWork = await db.agentTicketWork.findUniqueOrThrow({ where: { id: work.id } })
    assert.deepEqual(initialWork.lastChecks, { passed: 2, failed: 0, pending: 0 })

    // Snoozed session suppresses automatic feedback turns until snooze expires or is cleared.
    const futureSnooze = new Date(Date.now() + 3_600_000).toISOString()
    await db.devThreadLink.update({
      where: { id: writer.id },
      data: { organizeState: { snoozedUntil: futureSnooze, snoozed: true } },
    })
    host.state.comment = 'Feedback while snoozed'
    await sweep()
    assert.equal(notices.length, 0)

    // Clearing snooze while an incomplete formal dependency exists keeps feedback parked.
    const blocker = await db.task.create({
      data: {
        organizationId: writer.organizationId,
        teamId: writer.teamId,
        projectId: writer.projectId,
        title: 'Upstream PR #24',
        status: 'review',
      },
    })
    t.after(() => db.task.deleteMany({ where: { id: blocker.id } }))
    await db.taskDependency.create({ data: { taskId: task.id, dependsOnTaskId: blocker.id } })
    await db.devThreadLink.update({ where: { id: writer.id }, data: { organizeState: {} } })
    await sweep()
    assert.equal(notices.length, 0)

    // Completing the upstream dependency allows feedback delivery to resume.
    await db.task.update({ where: { id: blocker.id }, data: { status: 'done' } })
    await sweep()
    assert.equal(notices.length, 1)
  })
