import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { PrismaClient } from '@prisma/client'
import { devThreadAdmission } from '@nessie/executor-manage'
import { lockTicketForWork } from '@nessie/team-admin'
import { lockFeedbackAdmission, sweepRepositoryFeedback } from '../../src/control/repository-feedback.js'
import {
  claimRepositoryFeedback, expireRepositoryHints, readFeedbackRepository, readFeedbackScope,
} from '../../src/control/repository-feedback-scope.js'
import { lockTicketDeliveryTrigger } from '../../src/control/ticket-wake-lock.js'
import { readWriter } from '../../src/run/dev-ticket-writer.js'
import { writerPullRequestUrl } from '../../src/run/repository-feedback-changes.js'
import { feedbackHost, HEAD, injection } from './repository-feedback-host-fixture.js'
import { feedbackRoutingFixture } from './repository-feedback-routing-fixture.js'
import { testRetiredOpenPrFeedbackTightensBlockedBackoff } from './repository-feedback-retired-ci.js'

const dbOnly = { skip: !process.env.DATABASE_URL }

for (const provider of ['github', 'forgejo'] as const) {
  test(`${provider} recovers dropped and duplicated feedback for the same writer without granting authority`,
    { skip: !process.env.DATABASE_URL }, async t => {
      const { db, task, work, repository, source, writer, host, transport, notices, attempts, interruptions,
        sweep, deps, nextCheck, advance, from, send, acceptedRows } = await feedbackRoutingFixture(t, provider)
      assert.deepEqual(await send('wrong-key', 987, 'invalid'), { error: 401 })
      assert.deepEqual(await send('wrong-repo', 32), { error: 403 })
      assert.equal((await acceptedRows()).length, 0)
      const claimNow = new Date(from)
      const claims = await Promise.all([claimRepositoryFeedback(db, claimNow), claimRepositoryFeedback(db, claimNow)])
      assert.equal(claims.flat().filter(claim => claim.id === writer.id).length, 1)
      if (provider === 'github') {
        const claim = claims.flat().find(claim => claim.id === writer.id)!
        const scope = await readFeedbackScope(db, claim, deps().routes(db))
        assert.ok(scope)
        let contender: Promise<unknown> | undefined
        await db.$transaction(async wake => {
          const [{ pid: owner }] = await wake.$queryRaw<{ pid: number }[]>`SELECT pg_backend_pid() AS pid`
          await lockTicketDeliveryTrigger(wake, claim.workTriggerId!)
          let register!: (pid: number) => void
          const ready = new Promise<number>(resolve => { register = resolve })
          contender = db.$transaction(async feedback => {
            const [{ pid }] = await feedback.$queryRaw<{ pid: number }[]>`SELECT pg_backend_pid() AS pid`
            register(pid)
            await lockFeedbackAdmission(feedback, claim, scope)
          })
          // Wait for the real lock wait, so the old task-before-trigger order
          // creates a PostgreSQL deadlock when the wake takes the task lock.
          const pid = await ready
          let blocked = false
          for (let attempts = 0; attempts < 100 && !blocked; attempts++) {
            const [{ blockers }] = await wake.$queryRaw<{ blockers: number[] }[]>`SELECT pg_blocking_pids(${pid}::int) AS blockers`
            blocked = blockers.includes(owner)
            if (!blocked) await delay(10)
          }
          assert.ok(blocked)
          await lockTicketForWork(wake, task.id)
        }).finally(async () => { await contender })
      }
      await sweepRepositoryFeedback(deps(), nextCheck())
      assert.equal(notices.length, 0)
      assert.equal(await db.run.count({ where: { ticketWorkId: work.id } }), 1)

      host.state.retryAfter = '3600'
      await sweep()
      host.state.retryAfter = null
      const backedOff = await claimRepositoryFeedback(db, nextCheck())
      assert.ok(!backedOff.some(claim => claim.id === writer.id))
      advance(60 * 60_000)

      const duplicate = await Promise.all([send('valid', 987), send('valid', 987)])
      assert.deepEqual(duplicate.map(result => 'existing' in result && result.existing).sort(), [false, true])
      assert.equal((await acceptedRows()).length, 1)
      assert.ok(!JSON.stringify(await acceptedRows()).includes(injection))
      transport.connected = false
      Object.assign(host.state, { comment: injection, review: 'Bot report', inline: true, check: 'failure' })
      await sweep()
      assert.equal((await acceptedRows())[0]?.status, 'delivered')
      assert.equal(notices.length, 0)
      host.state.partial = true
      await sweep()
      host.state.partial = false
      assert.equal(notices.length, 0)
      // No webhook for the edit. A new worker dependency set keeps the same durable observation.
      host.state.comment = 'Edited request. ' + injection
      transport.connected = true
      transport.busy = true
      await sweep()
      assert.equal(notices.length, 0)
      transport.busy = false
      transport.loss = 'accepted'
      await sweep()
      assert.equal(notices.length, 1)
      assert.equal(await db.devTicketTurn.count({ where: { writerId: writer.id } }), 0)
      host.state.comment = 'A second edit while the old response is uncertain'
      const stale = await db.agentTriggerDelivery.create({ data: { triggerId: repository.id,
        launchRevision: repository.launchRevision, source: 'repository-feedback', subjectKey: writer.id,
        status: 'pending', payload: { kind: 'repositoryFeedback', status: 'waiting', number: 12 } } })
      const rotated = await db.agentTrigger.update({
        where: { id: repository.id }, data: { signingSecret: randomUUID() },
      })
      assert.notEqual(rotated.launchRevision, repository.launchRevision)
      await expireRepositoryHints(db, new Date())
      assert.equal((await db.agentTriggerDelivery.findUniqueOrThrow({ where: { id: stale.id } })).status, 'skipped')
      await db.$disconnect()
      const restarted = new PrismaClient()
      try { await sweep(restarted) } finally { await restarted.$disconnect() }
      assert.equal(await db.devTicketTurn.count({ where: { writerId: writer.id } }), 1)
      assert.equal((await readWriter(db, writer.id))?.pendingTurn, null)
      assert.equal(notices.length, 1)
      await sweep()
      assert.equal(notices.length, 2)
      assert.equal(new Set(attempts).size, 2)
      assert.equal(await db.devTicketTurn.count({ where: { writerId: writer.id } }), 2)
      assert.match(notices[0]!, provider === 'github' ? /Automated feedback/ : /unattributed discussion/)
      assert.ok(!notices[0]!.includes(injection))
      const wakeCount = (await db.agentTicketWork.findUniqueOrThrow({ where: { id: work.id } })).wakeCount
      assert.equal(wakeCount, 2)
      await sweep()
      assert.equal((await db.agentTicketWork.findUniqueOrThrow({ where: { id: work.id } })).wakeCount, wakeCount)
      assert.equal(notices.length, 2)
      await db.agentTicketWork.update({ where: { id: work.id }, data: { awaitingAnswerAt: new Date() } })
      host.state.comment = 'New feedback while awaiting a decision'
      await sweep()
      assert.equal(notices.length, 2)
      await db.agentTicketWork.update({ where: { id: work.id }, data: { awaitingAnswerAt: null } })
      transport.stopped = true
      await sweep()
      assert.equal(notices.length, 2)
      transport.stopped = false
      await db.agentTicketWork.update({ where: { id: work.id }, data: { status: 'parked' } })
      await sweep()
      assert.equal(notices.length, 2)
      await db.agentTicketWork.update({ where: { id: work.id }, data: { status: 'active' } })
      await db.agentTrigger.update({ where: { id: repository.id }, data: {
        config: { repositorySource: { ...source, teamId: randomUUID() } },
      } })
      const readCount = host.calls.length
      await sweep()
      assert.equal(host.calls.length, readCount)
      await db.agentTrigger.update({ where: { id: repository.id }, data: { config: { repositorySource: source } } })
      host.state.comment = 'An incoming update before reassignment'
      host.beforeRead(async () => {
        await db.task.update({ where: { id: task.id }, data: { assignmentRevision: { increment: 1 } } })
      })
      await sweep()
      assert.equal(notices.length, 2)
      await db.devTicketWriter.update({ where: { id: writer.id }, data: { feedbackCheckedAt: null } })
      assert.equal((await claimRepositoryFeedback(db, new Date())).some(claim => claim.id === writer.id), false)

      // Revoke the current assignment while the admitted remote call is in flight.
      await db.task.update({ where: { id: task.id }, data: { assignmentRevision: writer.assignmentRevision } })
      transport.beforeAccept = async () => {
        await db.task.update({ where: { id: task.id }, data: { assignmentRevision: { increment: 1 } } })
        if (provider === 'forgejo') {
          await db.devTicketWriter.update({ where: { id: writer.id }, data: {
            withdrawnAt: new Date(), releasedAt: new Date(), pendingTurn: null, pendingDigest: null,
          } })
        }
      }
      await sweep()
      assert.equal(notices.length, 3)
      assert.deepEqual(interruptions, [attempts.at(-1) + '/withdrawn/feedback-3'])
      const withdrawn = await readWriter(db, writer.id)
      assert.ok(withdrawn?.withdrawnAt)
      if (provider === 'github') assert.equal(withdrawn?.lastRunId, 'feedback-3')
      const acceptedAfterRevocation = await db.devTicketTurn.findFirst({ where: { writerId: writer.id, runId: 'feedback-3' } })
      assert.ok(acceptedAfterRevocation)
      assert.equal(withdrawn?.pendingTurn, null)

      // A distinct history still follows this retired PR to its own closure.
      // It must not enqueue a new T3 turn or read the retired PR again.
      await db.devTicketWriter.update({ where: { id: writer.id }, data: { releasedAt: new Date() } })
      const lastPublished = provider === 'github' ? { ...writer, prNumber: 14 } : writer
      if (lastPublished.prNumber === 14) {
        await db.agentTriggerDelivery.create({ data: { triggerId: repository.id,
          launchRevision: rotated.launchRevision, source: 'repository-feedback', subjectKey: randomUUID(),
          status: 'delivered', payload: { kind: 'repositoryFeedback', status: 'observed', number: 14, state: 'merged' } } })
      }
      await db.agentTicketWork.update({ where: { id: work.id }, data: { triggerId: null,
        lastPrState: lastPublished.prNumber === 14 ? 'MERGED' : 'OPEN', pullRequestUrl: writerPullRequestUrl(lastPublished) } })
      host.state.pull.state = 'closed'
      if (provider === 'forgejo') host.state.pull.head.ref = 'refs/pull/12/head'
      await sweep()
      const terminal = await db.agentTriggerDelivery.findFirst({ where: { triggerId: repository.id,
        subjectKey: writer.id, payload: { path: ['state'], equals: 'closed' } } })
      assert.ok(terminal)
      const projected = await db.agentTicketWork.findUniqueOrThrow({ where: { id: work.id } })
      assert.equal(projected.lastPrState, lastPublished.prNumber === 14 ? 'MERGED' : 'CLOSED')
      assert.equal(projected.pullRequestUrl, writerPullRequestUrl(lastPublished))
      const terminalCalls = host.calls.length
      await sweep()
      assert.equal(host.calls.length, terminalCalls)
      assert.equal(notices.length, 3)
    })
}

test('feedback and another environment admit the same Computer before locking the ticket', dbOnly, async t => {
  const { db, seed, task, env, machine, writer, deps, nextCheck } = await feedbackRoutingFixture(t, 'github')
  const other = await db.devEnvironment.create({ data: {
    teamId: env.teamId, organizationId: env.organizationId, machineId: machine.id,
  } })
  const [claim] = await claimRepositoryFeedback(db, nextCheck())
  const scope = await readFeedbackScope(db, claim!, deps().routes(db))
  assert.ok(scope)
  let competing: Promise<unknown> | undefined
  await db.$transaction(async start => {
    const [{ pid: owner }] = await start.$queryRaw<{ pid: number }[]>`SELECT pg_backend_pid() AS pid`
    await start.$queryRaw`SELECT id FROM dev_environments WHERE id = ${other.id}::uuid FOR UPDATE`
    await start.$queryRaw`SELECT id FROM executors WHERE id = ${machine.id}::uuid FOR NO KEY UPDATE`
    let register!: (pid: number) => void
    const ready = new Promise<number>(resolve => { register = resolve })
    competing = db.$transaction(async feedback => {
      const [{ pid }] = await feedback.$queryRaw<{ pid: number }[]>`SELECT pg_backend_pid() AS pid`
      register(pid)
      await lockFeedbackAdmission(feedback, claim!, scope)
      await devThreadAdmission(feedback, 'dev-fixture', env, task.id, null, { id: writer.id, active: true })
    })
    const pid = await ready
    let blocked = false
    for (let attempts = 0; attempts < 100 && !blocked; attempts++) {
      const [{ blockers }] = await start.$queryRaw<{ blockers: number[] }[]>`SELECT pg_blocking_pids(${pid}::int) AS blockers`
      blocked = blockers.includes(owner)
      if (!blocked) await delay(10)
    }
    assert.ok(blocked)
    await devThreadAdmission(start, 'dev-fixture', other, task.id, seed.editorId)
  }).finally(async () => { await competing })
})

test('a moved writer closes an absent feedback send on the source without replay', dbOnly, async t => {
  const { db, writer, host, transport, attempts, notices, sweep } = await feedbackRoutingFixture(t, 'github')
  await sweep()
  host.state.comment = 'Please check this change'
  transport.loss = 'before'
  await sweep()
  assert.ok((await readWriter(db, writer.id))?.pendingTurn)
  transport.moved = true
  transport.loss = null
  await sweep()
  const row = await db.devTicketWriter.findUniqueOrThrow({ where: { id: writer.id } })
  assert.equal(row.pendingTurn, null)
  assert.equal(Object.hasOwn(row.feedbackState as object, 'outbox'), false)
  await sweep()
  assert.equal(attempts.length, 1)
  assert.equal(notices.length, 0)
})

test('lost acceptance on a disabled trigger still records and interrupts the accepted run', dbOnly, async t => {
  const { db, writer, repository, host, transport, notices, attempts, interruptions, sweep } =
    await feedbackRoutingFixture(t, 'github')
  await sweep()
  host.state.comment = 'Please check this change'
  transport.loss = 'accepted'
  transport.beforeAccept = async () => {
    await db.agentTrigger.update({ where: { id: repository.id }, data: { enabled: false } })
  }
  await sweep()
  assert.equal(notices.length, 1)
  assert.equal(await db.devTicketTurn.count({ where: { writerId: writer.id } }), 0)
  await sweep()
  const recorded = await db.devTicketTurn.findFirstOrThrow({ where: { writerId: writer.id } })
  assert.equal(recorded.runId, 'feedback-1')
  assert.deepEqual(interruptions, [attempts[0] + '/withdrawn/feedback-1'])
  assert.ok((await readWriter(db, writer.id))?.withdrawnAt)
  assert.equal((await readWriter(db, writer.id))?.pendingTurn, null)
})

test('a refused request retries identical current feedback without another wake', dbOnly, async t => {
  const { db, work, writer, host, transport, attempts, notices, sweep } = await feedbackRoutingFixture(t, 'github')
  await sweep()
  host.state.comment = 'Unchanged feedback'
  transport.refused = true
  await sweep()
  assert.equal(notices.length, 0)
  assert.equal((await readWriter(db, writer.id))?.pendingTurn, null)
  await sweep()
  assert.equal(notices.length, 1)
  assert.equal(new Set(attempts).size, 2)
  assert.equal((await db.agentTicketWork.findUniqueOrThrow({ where: { id: work.id } })).wakeCount, 1)
})

test('a proven absent request cannot send a superseded check failure', dbOnly, async t => {
  const { db, writer, transport, host, attempts, notices, sweep } = await feedbackRoutingFixture(t, 'github')
  await sweep()
  host.state.check = 'failure'
  transport.loss = 'before'
  await sweep()
  assert.equal(attempts.length, 1)
  assert.ok((await readWriter(db, writer.id))?.pendingTurn)
  host.state.check = 'success'
  await sweep()
  assert.equal((await readWriter(db, writer.id))?.pendingTurn, null)
  await sweep()
  assert.equal(attempts.length, 1)
  assert.deepEqual(notices, [])
})

test('a proven absent current request retries on the original key', dbOnly, async t => {
  const { db, writer, transport, host, attempts, notices, sweep } = await feedbackRoutingFixture(t, 'github')
  await sweep()
  host.state.check = 'failure'
  transport.loss = 'before'
  await sweep()
  await sweep()
  assert.equal((await readWriter(db, writer.id))?.pendingTurn, null)
  assert.equal(notices.length, 0)
  await sweep()
  assert.equal(notices.length, 1)
  assert.deepEqual(attempts, [attempts[0], attempts[0]])
})

test('receipt recovery works in blocked threads and parked ticket work', dbOnly, async t => {
  const { db, writer, work, transport, host, notices, interruptions, sweep } = await feedbackRoutingFixture(t, 'github')
  await sweep()
  const conditions = [
    { status: 'interrupted' }, { status: 'cancelled' }, { status: 'rolled_back' }, { status: 'failed' },
    { snoozed: true }, { readOnly: true }, { stopped: true }, { questions: 1 },
  ]
  for (const [index, condition] of [...conditions, {}].entries()) {
    host.state.comment = 'Feedback item ' + index
    transport.loss = 'accepted'
    await sweep()
    assert.ok((await readWriter(db, writer.id))?.pendingTurn)
    Object.assign(transport, condition)
    const parked = index === conditions.length
    if (parked) await db.agentTicketWork.update({ where: { id: work.id }, data: { status: 'parked' } })
    await sweep()
    assert.equal((await readWriter(db, writer.id))?.pendingTurn, null, JSON.stringify(condition))
    assert.equal(await db.devTicketTurn.count({ where: { writerId: writer.id } }), index + 1)
    assert.equal(notices.length, index + 1)
    Object.assign(transport, { status: 'completed', snoozed: false, readOnly: false, stopped: false, questions: 0 })
  }
  assert.deepEqual(interruptions, [])
})

test('a matching truncated message does not prove an uncertain notice was absent', dbOnly, async t => {
  const { db, writer, transport, host, attempts, sweep } = await feedbackRoutingFixture(t, 'github')
  await sweep()
  host.state.comment = 'A notice with evidence'
  transport.loss = 'accepted'
  await sweep()
  transport.textLimit = 30
  await sweep()
  assert.ok((await readWriter(db, writer.id))?.pendingTurn)
  assert.equal(attempts.length, 1)
  transport.textLimit = Number.POSITIVE_INFINITY
  await sweep()
  assert.equal((await readWriter(db, writer.id))?.pendingTurn, null)
  assert.equal(await db.devTicketTurn.count({ where: { writerId: writer.id } }), 1)
})

test('replayed bot review ids do not produce a second delivered notice', dbOnly, async t => {
  const { db, writer, work, host, notices, sweep, sendReview } = await feedbackRoutingFixture(t, 'github')
  await sweep()
  host.state.review = 'Automated candidate report'
  assert.ok('dedupeKey' in await sendReview('report', 115))
  await sweep()
  assert.match(notices[0]!, /Automated feedback/)
  host.state.reviewReplay = true
  assert.ok('dedupeKey' in await sendReview('repost', 512))
  await sweep()
  assert.equal(notices.length, 1)
  assert.equal(await db.devTicketTurn.count({ where: { writerId: writer.id } }), 1)
  assert.equal((await db.agentTicketWork.findUniqueOrThrow({ where: { id: work.id } })).wakeCount, 1)
})

test('a signed delayed delivery after changing the assignee cannot reach the previous writer', dbOnly, async t => {
  const { db, seed, task, host, notices, sweep, send, acceptedRows } = await feedbackRoutingFixture(t, 'forgejo')
  await sweep()
  const replacement = await db.agent.create({ data: {
    organizationId: seed.organizationId, teamId: seed.teamId, name: 'Replacement assignee',
  } })
  await db.task.update({ where: { id: task.id }, data: {
    assigneeAgentId: replacement.id,
  } })
  host.state.comment = injection
  assert.ok('dedupeKey' in await send('delayed-after-reassignment', 987))
  const calls = host.calls.length
  await sweep()
  assert.deepEqual(notices, [])
  assert.equal(host.calls.length, calls)
  assert.equal((await acceptedRows())[0]?.status, 'pending')
})

test('the team binding is checked again after the candidate has been claimed', dbOnly, async t => {
  const { db, writer, repository, source, nextCheck } = await feedbackRoutingFixture(t, 'forgejo')
  const [claim] = await claimRepositoryFeedback(db, nextCheck())
  assert.ok(await readFeedbackRepository(db, claim!, writer))
  await db.agentTrigger.update({ where: { id: repository.id }, data: {
    config: { repositorySource: { ...source, teamId: randomUUID() } },
  } })
  assert.equal(await readFeedbackRepository(db, claim!, writer), undefined)
})

test('Forgejo preserves two PR outcomes when a second PR lands the first PR’s commit', dbOnly, async t => {
  const { db, writer, task, work, repository, host, deps, notices, nextCheck } = await feedbackRoutingFixture(t, 'forgejo')
  await sweepRepositoryFeedback(deps(), nextCheck())
  const first = await db.devTicketWriter.findUniqueOrThrow({ where: { id: writer.id } })
  const secondId = randomUUID()
  const intent = { ...writer.intent }
  delete intent.transfer
  const other = { ...writer, id: secondId, prNumber: 14, branch: 'nessie/another-pr', intent }
  await db.devTicketWriter.update({ where: { id: writer.id }, data: { releasedAt: new Date() } })
  await db.devTicketWriter.create({ data: {
    id: other.id, taskId: task.id, workId: work.id, agentId: first.agentId, projectId: first.projectId,
    teamId: first.teamId, organizationId: first.organizationId, assignmentRevision: first.assignmentRevision,
    generation: first.generation, source: 't3', requestKey: randomUUID(), sessionId: 'another-writer',
    machineId: first.machineId, intent: intent as unknown as import('@prisma/client').Prisma.InputJsonObject,
    branch: other.branch, prNumber: other.prNumber, prHead: HEAD, releasedAt: new Date(),
  } })
  await db.agentTicketWork.update({ where: { id: work.id }, data: { pullRequestUrl: writerPullRequestUrl(other) } })
  const second = feedbackHost(other)
  second.state.pull.state = 'closed'
  second.state.pull.merged = true
  second.state.mergeCommit = HEAD
  // A host response for the wrong PR cannot turn A terminal, even with A's
  // original publisher, marker, branch and the same commit as B.
  host.state.pull.number = 14
  host.state.pull.state = 'closed'
  host.state.pull.merged = true
  host.state.mergeCommit = HEAD
  await sweepRepositoryFeedback({ ...deps(), host: async () =>
    (path, body, options) => path.endsWith('/pulls/14') ? second.request(path, body, options) : host.request(path, body, options),
  }, nextCheck())
  assert.equal(await db.agentTriggerDelivery.count({ where: { triggerId: repository.id,
    subjectKey: writer.id, payload: { path: ['state'], equals: 'merged' } } }), 0)
  host.state.pull.number = 12
  host.state.pull.state = 'closed'
  host.state.pull.merged = false
  host.state.mergeCommit = null
  host.state.pull.head.ref = 'refs/pull/12/head'
  second.state.pull.head.ref = 'refs/pull/14/head'
  await sweepRepositoryFeedback({ ...deps(), host: async () =>
    (path, body, options) => path.endsWith('/pulls/14') ? second.request(path, body, options) : host.request(path, body, options),
  }, nextCheck())
  const rows = await db.agentTriggerDelivery.findMany({ where: { triggerId: repository.id,
    subjectKey: { in: [writer.id, other.id] } } })
  assert.ok(rows.some(row => row.subjectKey === writer.id && (row.payload as { state?: string }).state === 'closed'))
  assert.ok(rows.some(row => row.subjectKey === other.id && (row.payload as { state?: string }).state === 'merged'))
  const observed = await db.devTicketWriter.findUniqueOrThrow({ where: { id: other.id },
    select: { feedbackState: true } })
  assert.equal((observed.feedbackState as { snapshot: { mergeCommit: string } }).snapshot.mergeCommit, HEAD)
  const deliveryWork = await db.agentTicketWork.findUniqueOrThrow({ where: { id: work.id } })
  assert.equal(deliveryWork.lastPrState, 'MERGED')
  assert.deepEqual((deliveryWork.deliveryReceipt as { forgejoLiveMerge: unknown }).forgejoLiveMerge,
    { sha: HEAD, pullRequestUrl: writerPullRequestUrl(other) })
  assert.deepEqual(notices, [])
})

test('resolutions reach the writer after an intervening unknown conflict or queue read', dbOnly, async t => {
  const { host, notices, sweep } = await feedbackRoutingFixture(t, 'github')
  await sweep()
  host.state.pull.mergeable = false
  host.state.queue = true
  await sweep()
  assert.match(notices[0]!, /Conflicts present\. Queue queued/)
  host.state.pull.mergeable = null
  host.state.queueReadFails = true
  await sweep()
  assert.equal(notices.length, 1)
  host.state.pull.mergeable = true
  host.state.queueReadFails = false
  host.state.queue = false
  await sweep()
  assert.equal(notices.length, 2)
  assert.match(notices[1]!, /Conflicts clear\. Queue clear/)
})

test('Forgejo records later inline batches and delivers currently verified findings', dbOnly, async t => {
  const { host, notices, sweep } = await feedbackRoutingFixture(t, 'forgejo')
  await sweep()
  Object.assign(host.state, { reviewCount: 120, check: 'failure' })
  await sweep()
  assert.ok(host.calls.some(path => path.endsWith('/reviews/1000/comments')))
  assert.match(notices[0]!, /status 108 failed, action 110 failed/)
  await sweep()
  assert.match(notices[1]!, /inline 3024/)
  assert.doesNotMatch(notices[1]!, /inline 3000|entries were removed/)
})

test('a retried feedback notice does not dispatch when lastRunId advances before startDispatch', dbOnly, async t => {
  const { db, writer, host, transport, attempts, notices, sweep } = await feedbackRoutingFixture(t, 'github')
  await sweep()
  host.state.comment = 'Unchanged feedback before concurrent turn'
  transport.refused = true
  await sweep()
  assert.equal(attempts.length, 1)
  assert.equal(notices.length, 0)
  transport.afterRead = async () => {
    await db.devTicketWriter.update({ where: { id: writer.id }, data: { lastRunId: 'ordinary-send-1' } })
  }
  await sweep()
  assert.equal(attempts.length, 1)
  assert.equal(notices.length, 0)
  assert.equal((await readWriter(db, writer.id))?.pendingTurn, null)
})

test('retired open-PR feedback sweep updates snapshot/lastChecks and tightens blocked backoff', dbOnly,
  testRetiredOpenPrFeedbackTightensBlockedBackoff)
