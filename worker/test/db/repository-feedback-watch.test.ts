import assert from 'node:assert/strict'
import { test } from 'node:test'
import { t3TurnBusy } from '@nessie/mcp-manage'
import { writerPullRequestUrl } from '../../src/run/repository-feedback-changes.js'
import { OTHER_HEAD } from './repository-feedback-host-fixture.js'
import { feedbackRoutingFixture } from './repository-feedback-routing-fixture.js'

for (const provider of ['github', 'forgejo'] as const) {
  test(`${provider} routes changed-head feedback past only the writer's own PR watch`,
    { skip: !process.env.DATABASE_URL }, async t => {
      const { db, writer, host, transport, sweep, notices, attempts, makeClient, interruptions } =
        await feedbackRoutingFixture(t, provider)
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

      transport.loss = 'accepted'
      await sweep()
      assert.equal(await wakes(), 1)
      assert.equal(notices.length, 1)
      transport.recentRuns = undefined
      await sweep()
      await sweep()
      assert.equal(await wakes(), 1)
      assert.equal(attempts.length, 1)
      assert.equal(await db.devTicketTurn.count({ where: { writerId: writer.id } }), 1)
      assert.equal(transport.settled, false)
      assert.deepEqual(interruptions, [])
    })
}
