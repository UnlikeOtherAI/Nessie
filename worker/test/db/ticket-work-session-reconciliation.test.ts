import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test, type TestContext } from 'node:test'
import { PrismaClient } from '@prisma/client'
import { enqueueRunExecution } from '@nessie/db'
import { ticketTimeline } from '@nessie/mcp-manage'
import { QueueRetryAfterError } from '@nessie/runtime'
import { DevSessionOrganizeStateSchema, RunExecuteJobPayloadSchema } from '@nessie/schemas'
import { saveClosureObservation, settleMergedWriter } from '../../src/control/ticket-merge-reconciliation.js'
import { fixtureAtRestKeyRing as ring } from '../../src/run/at-rest-key-ring.fixture.js'
import { loadCrashCheckpoint, persistCrashCheckpoint } from '../../src/run/execute/crash-checkpoint.js'
import { claimRunForExecution, withRunExecutorFence } from '../../src/run/execute/lifecycle.js'
import { admitRunJob } from '../../src/run/execute/run-job-admission.js'
import { createToolExecutionRecorder } from '../../src/run/loop-resume.js'
import { guardTicketRedelivery, recoverDrainedTicketRuns } from '../../src/run/ticket-drain-recovery.js'
import { drainTicketJobs, move, newTask, seedTicketWork } from './ticket-work-fixture.js'
import { setup } from './ticket-work-setup-fixture.js'
import { withheldTurn } from '../../src/run/dev-ticket-follow.js'
import { readWriter } from '../../src/run/dev-ticket-writer.js'
import { writerPullRequestUrl } from '../../src/run/repository-feedback-changes.js'
import { HEAD } from './repository-feedback-host-fixture.js'
import { feedbackRoutingFixture } from './repository-feedback-routing-fixture.js'

const dbOnly = { skip: !process.env.DATABASE_URL }

const modes = ['pickup', 'unassigned', 'combined', 'manual'] as const

// Changing a rule after admission invalidates its existing delivery, even if
// the old config is written back. Admit a separate ticket under each rule.
async function startDrainCase(t: TestContext, mode: typeof modes[number]) {
  if (mode === 'combined' || mode === 'manual') {
    const f = await setup(t, mode === 'manual')
    const id = await f.task()
    await f.assign(id)
    await f.enter(id)
    if (mode === 'manual') await f.request(id)
    await f.replay()
    return { db: f.db, s: f.s, task: await f.db.task.findUniqueOrThrow({ where: { id } }) }
  }
  const db = new PrismaClient()
  const s = await seedTicketWork(db, { assignOnPickup: mode === 'pickup' })
  t.after(async () => { await s.cleanup(); await db.$disconnect() })
  const { id } = await newTask(db, s)
  await move(db, s, id, s.columns.inProgress)
  await drainTicketJobs(db, s, new Set())
  return { db, s, task: await db.task.findUniqueOrThrow({ where: { id } }) }
}

for (const mode of modes) {
  test(`a ticket resumes a lost drain delivery once (${mode})`, dbOnly, async t => {
    const { db, s, task } = await startDrainCase(t, mode)
    assert.equal(task.assigneeAgentId, mode === 'unassigned' ? null : s.agentId)
    const work = await db.agentTicketWork.findFirstOrThrow({ where: { triggerId: s.triggerId, taskId: task.id } })
    const run = await db.run.findFirstOrThrow({ where: { ticketWorkId: work.id } })
    const runId = run.id
    const job = await db.queueJob.findFirstOrThrow({ where: { runId, topic: 'run.execute' } })
    const input = RunExecuteJobPayloadSchema.parse(job.payload)
    const result = { toolName: 'dev_thread_send', inputSummary: 'wait for review', output: 'sent once', success: true }
    await withRunExecutorFence(runId, async () => {
      const claim = await claimRunForExecution(db, runId)
      assert.ok(claim.token)
      assert.equal(await persistCrashCheckpoint(db, { agentId: s.agentId, organizationId: s.organizationId,
        rootMessageId: null, runId, threadId: work.threadId, taskId: input.taskId }, claim.token, {
        budgetRecoveryAttempted: false, compactionAttempts: 0, compactionLastIteration: null, elapsedMs: 500,
        invocations: [], iterations: 1, lastAssistantText: '', outputFinalizationPending: false,
        outputFinalizationReason: null, outputFinalizationUsed: false, messages: [{ role: 'user', content: 'check' }],
        pendingToolCalls: null, retriesUsed: 0, signatureCounts: {}, toolCallsUsed: 1, toolFailureCounts: {},
        toolMs: 5, toolResults: { once: result }, woundDown: false,
      }, ring), 1)
    })
    const retry = await db.queueJob.update({ where: { id: job.id }, data: {
      status: 'processing', attempt: 2, errorMessage: 'worker_drain_timeout',
      lockedUntil: new Date(Date.now() + 60_000),
    } })
    let duplicate = false
    await withRunExecutorFence(runId, async () => {
      const deps = { prisma: db } as Parameters<typeof admitRunJob>[0]
      assert.equal(await admitRunJob(deps, input, { attempt: 2, maxAttempts: retry.maxAttempts,
        onBusyTicket: () => { duplicate = true } }), null)
    })
    assert.equal(duplicate, true)
    await assert.rejects(guardTicketRedelivery(db, retry, runId), (error: unknown) =>
      error instanceof QueueRetryAfterError && error.delayMs > 60_000)
    await guardTicketRedelivery(db, { ...retry, attempt: 3 }, runId)
    // A second delivery needs its own transaction-scoped admission, even for the same run.
    const competingKey = `competing-ticket:${runId}`
    assert.ok(await db.$transaction(tx => enqueueRunExecution(tx, input, competingKey)))
    const competing = await db.queueJob.findFirstOrThrow({
      where: { runId, topic: 'run.execute', idempotencyKey: competingKey, status: 'pending' },
    })
    await guardTicketRedelivery(db, retry, runId)
    await db.queueJob.delete({ where: { id: competing.id } })
    const third = await db.queueJob.update({ where: { id: job.id }, data: {
      attempt: 3, maxAttempts: 4, errorMessage: 'Ticket run still owns its executor claim' } })
    await db.run.update({ where: { id: runId }, data: { executorHeartbeatAt: new Date(0) } })
    await assert.rejects(guardTicketRedelivery(db, third, runId), QueueRetryAfterError)

    // A legacy acknowledgement can precede the last checkpoint by a few seconds.
    await db.run.update({ where: { id: runId }, data: { executorHeartbeatAt: new Date() } })
    await db.$executeRaw`UPDATE queue_jobs SET status = 'done', locked_until = NULL,
      error_message = 'worker_drain_timeout',
      completed_at = now() - interval '5 seconds'
      WHERE id = ${job.id}::uuid`
    const recover = () => recoverDrainedTicketRuns(db, ring)
    assert.equal(await recover(), 0, 'never take over a live executor')
    await db.run.update({ where: { id: runId }, data: { executorHeartbeatAt: new Date(0) } })
    await db.agentTicketWork.update({ where: { id: work.id }, data: { awaitingAnswerAt: new Date() } })
    assert.equal(await recover(), 0, 'a human decision is pending')
    await db.agentTicketWork.update({ where: { id: work.id }, data: { awaitingAnswerAt: null } })
    await db.task.update({ where: { id: task.id }, data: { archivedAt: new Date() } })
    assert.equal(await recover(), 0, 'an archived ticket retains its status but is outside the rule')
    await db.task.update({ where: { id: task.id }, data: { archivedAt: null, status: 'done' } })
    assert.equal(await recover(), 0, 'the ticket is already in an end column')
    const other = await db.board.create({ data: { organizationId: s.organizationId, projectId: s.projectId,
      name: 'Different board', isDefault: false, position: 1 } })
    await db.boardColumn.create({ data: { organizationId: s.organizationId, boardId: other.id,
      name: 'In progress', category: 'in_progress', position: 0 } })
    await db.task.update({ where: { id: task.id }, data: { status: task.status, boardId: other.id } })
    assert.equal(await recover(), 0, 'the ticket moved to another board in the same project')
    await db.task.update({ where: { id: task.id }, data: { boardId: task.boardId } })
    if (mode === 'combined' || mode === 'manual') {
      await db.task.update({ where: { id: task.id }, data: { assigneeAgentId: null, assigneeUserId: null } })
      assert.equal(await recover(), 0, 'the rule still requires the assigned agent')
      await db.task.update({ where: { id: task.id }, data: { assigneeUserId: s.editorId } })
      assert.equal(await recover(), 0, 'the initiating person cannot replace the required agent')
    }
    await db.task.update({ where: { id: task.id }, data: { assigneeAgentId: null, assigneeUserId: s.outsiderId } })
    assert.equal(await recover(), 0, 'the original assignment no longer owns the ticket')
    await db.task.update({ where: { id: task.id },
      data: { assigneeAgentId: task.assigneeAgentId, assigneeUserId: task.assigneeUserId } })
    const policy = { deliveryPolicy: { versionId: randomUUID(), provider: 'codex', model: 'reviewer' } }
    await db.agentTicketWork.update({ where: { id: work.id }, data: { deliveryReceipt: policy } })
    const later = await db.toolCall.create({ data: { runId, agentId: s.agentId, toolName: 'dev_thread_send',
      inputSummary: 'unconfirmed', startedAt: new Date() } })
    assert.equal(await recover(), 0, 'an unfinished tool call cannot be replayed')
    // Ordinary tool telemetry can end after persistence and on a different clock.
    await db.toolCall.update({ where: { id: later.id }, data: { endedAt: new Date(Date.now() + 1000) } })
    const effect = await db.runToolEffect.create({ data: { runId, toolName: 'dev_thread_send',
      toolCallId: 'other', state: 'dispatched' } })
    const where = { id: effect.id }
    assert.equal(await recover(), 0, 'an outstanding dispatch may have reached T3')
    await db.runToolEffect.update({ where, data: { state: 'interrupted' } })
    assert.equal(await recover(), 0, 'the outcome remains unconfirmed')
    await db.runToolEffect.update({ where, data: { state: 'completed', result } })
    assert.equal(await recover(), 0, 'the dispatch is missing from the checkpoint')
    await db.runToolEffect.update({ where, data: { toolCallId: 'once' } })
    const bind = (message: string) => db.$executeRaw`UPDATE queue_jobs
      SET payload = jsonb_set(payload, '{messageId}', to_jsonb(${message}::text)) WHERE id = ${job.id}::uuid`
    await bind(randomUUID())
    assert.equal(await recover(), 0, 'different trigger message')
    await bind(input.messageId)
    const checkpoint = await db.runCheckpoint.findUniqueOrThrow({ where: { runId } })
    assert.ok(checkpoint.crashStateArchive)
    await db.runCheckpoint.update({ where: { runId }, data: { crashStateArchive: new Uint8Array([0]) } })
    assert.equal(await recover(), 0, 'never restart from the prompt if the checkpoint cannot be read')
    await db.runCheckpoint.update({ where: { runId }, data: { crashStateArchive: checkpoint.crashStateArchive } })
    await db.run.update({ where: { id: runId }, data: { executorToken: randomUUID() } })
    assert.equal(await recover(), 0, 'a different executor has since taken over')
    // One predecessor timed out. The other handed back its claim just after the duplicate finished.
    await db.run.update({ where: { id: runId }, data: mode === 'pickup' || mode === 'manual'
      ? { executorToken: checkpoint.crashExecutorToken }
      : { executorToken: null, executorHeartbeatAt: null } })
    assert.deepEqual((await Promise.all([recover(), recover()])).sort(), [0, 1])
    assert.equal(await recover(), 0)
    const again = await db.queueJob.findMany({ where: { runId, topic: 'run.execute', status: 'pending' } })
    assert.equal(again.length, 1)
    assert.equal(again[0]!.maxAttempts, 2)
    assert.deepEqual((await db.agentTicketWork.findUniqueOrThrow({ where: { id: work.id } })).deliveryReceipt, policy)
    assert.deepEqual(RunExecuteJobPayloadSchema.parse(again[0]!.payload), input)
    await withRunExecutorFence(runId, async () => {
      const takeover = await claimRunForExecution(db, runId)
      assert.ok(takeover.claimed)
      assert.equal(takeover.priorStatus, 'running')
      const restored = (await loadCrashCheckpoint(db, runId, ring))?.toolResults
      assert.deepEqual(restored, { once: result })
      const recorder = createToolExecutionRecorder({
        restored,
        executeTool: async () => assert.fail('must not send again'),
        onRecorded: async () => assert.fail('must not persist a second receipt'),
      })
      assert.equal((await recorder.executeTool('dev_thread_send', {}, 'once')).output, result.output)
    })
    assert.equal(await db.run.count({ where: { ticketWorkId: work.id } }), 1)
  })
}

for (const origin of ['project', 'private', 'other project', 'queued', 'lost receipt', 'hold during send'] as const) {
  test(`a PR notice only shares a fresh reply on a visible project turn: ${origin}`, dbOnly, async t => {
    const { db, writer, work, link, makeClient, transport, host, sweep, notices } =
      await feedbackRoutingFixture(t, 'github')
    const scopeId = origin === 'other project' ? randomUUID() : link.projectId
    const audience = { basis: [{ scopeType: 'project', scopeId }], delegationIds: [],
      privateSources: origin === 'private' ? [{ sourceChannelId: randomUUID(), sourceAuthorUserId: null }] : [] }
    await db.devTicketTurn.create({ data: { writerId: writer.id, requestKey: writer.requestKey,
      runId: 'initial', digest: 'fixture', receipt: { audience, launch: true } } })
    await sweep()
    host.state.comment = 'A new review'
    transport.queued = origin === 'queued'
    if (origin === 'lost receipt') transport.loss = 'accepted'
    if (origin === 'hold during send') transport.beforeAccept = async () => {
      await db.agentTicketWork.update({ where: { id: work.id }, data: { awaitingAnswerAt: new Date() } })
    }
    await sweep()
    if (origin === 'lost receipt') await sweep()
    assert.equal(notices.length, 1)
    const current = await readWriter(db, writer.id)
    assert.ok(current)
    assert.equal(current.lastRunId, 'feedback-1')
    const raw = await makeClient().read(link.threadId!, { limit: 10, beforePosition: Number.MAX_SAFE_INTEGER })
    const notice = raw.items.at(-1)
    assert.ok(notice)
    assert.equal(notice.runId, current.lastRunId)
    raw.items.push({ ...notice, type: 'assistant_message', itemId: randomUUID(), position: notice.position + 1,
      text: 'Checked the pull request' })
    const visible = await ticketTimeline(db, link, raw)
    const shown = origin === 'project'
    assert.equal(visible.latestTurnVisible, shown)
    assert.deepEqual(visible.items.map(i => i.type), shown ? ['user_message', 'assistant_message'] : [])
    const why = await withheldTurn(db, current, link)
    if (shown) assert.equal(why, null)
    else assert.match(why ?? '', /reply is unavailable/)
  })
}

test('a newly conflicting branch wakes a waiting ticket without sending or answering for a person', dbOnly, async t => {
  const { db, host, writer, work, sweep, notices } = await feedbackRoutingFixture(t, 'github')
  await db.agentTicketWork.update({ where: { id: work.id },
    data: { pullRequestUrl: writerPullRequestUrl(writer), awaitingAnswerAt: new Date() } })
  host.state.pull.mergeable = false
  await sweep()
  const reminder = await db.agentReminder.findFirstOrThrow({ where: { workId: work.id, status: 'pending' } })
  assert.match(reminder.note, /conflicts/)
  assert.ok((await db.agentTicketWork.findUniqueOrThrow({ where: { id: work.id } })).awaitingAnswerAt)
  assert.equal(notices.length, 0)
})

test('external merge wakes the ticket once even when the writer is offline and a question is open', dbOnly, async t => {
  const { db, host, writer, work, transport, sweep, notices, deps, link } = await feedbackRoutingFixture(t, 'github')
  await db.agentTicketWork.update({ where: { id: work.id },
    data: { pullRequestUrl: writerPullRequestUrl(writer), awaitingAnswerAt: new Date() } })
  transport.connected = false
  host.state.pull.state = 'closed'
  host.state.pull.merged = true
  host.state.mergeCommit = HEAD
  host.state.followUps.push(
    { ...host.state.pull, number: 13, merge_commit_sha: 'd'.repeat(40) },
    { ...host.state.pull, number: 14, merge_commit_sha: 'e'.repeat(40), body: 'Unrelated branch reuse' },
  )
  await sweep()
  const reminder = await db.agentReminder.findFirstOrThrow({ where: { workId: work.id, status: 'pending' } })
  assert.ok(reminder.note?.includes(HEAD))
  assert.ok(reminder.note?.includes('#13'))
  assert.ok(!reminder.note?.includes('#14'))
  await db.agentReminder.update({ where: { id: reminder.id }, data: { note: 'Checked the change' } })
  await sweep()
  assert.equal((await db.agentReminder.findUniqueOrThrow({ where: { id: reminder.id } })).note, 'Checked the change')
  assert.equal(notices.length, 0)
  transport.connected = true
  const remote = deps()
  const settle = () => settleMergedWriter(db, writer, link, remote.resolver, remote.connect, remote.routes())
  transport.busy = true
  assert.equal(await settle(), false)
  transport.busy = false
  assert.equal(await settle(), true)
  assert.ok(transport.settled)
})

test('a later ordinary turn is not bound to an earlier move or its publication head', dbOnly, async t => {
  const { db, host, writer, work, transport, sweep, deps, link } = await feedbackRoutingFixture(t, 'github')
  await db.agentTicketWork.update({ where: { id: work.id }, data: { pullRequestUrl: writerPullRequestUrl(writer) } })
  host.state.pull.state = 'closed'
  host.state.pull.merged = true
  host.state.mergeCommit = HEAD
  await sweep()
  await db.$executeRaw`UPDATE dev_ticket_writers SET
    intent = intent || '{"resumedRun":"prior-run","unconfirmedMoveRun":"older-run"}'::jsonb,
    pr_head = ${'f'.repeat(40)} WHERE id = ${writer.id}::uuid`
  const current = await readWriter(db, writer.id)
  assert.ok(current)
  assert.notEqual(current.lastRunId, current.intent.resumedRun)
  const remote = deps()
  assert.equal(await settleMergedWriter(db, current, link, remote.resolver, remote.connect, remote.routes()), true)
  assert.ok(transport.settled)
})

test('a retired writer with an already observed external merge still wakes active work', dbOnly, async t => {
  const { db, host, writer, work, sweep, notices, deps, transport, link } = await feedbackRoutingFixture(t, 'github')
  await db.agentTicketWork.update({ where: { id: work.id },
    data: { pullRequestUrl: writerPullRequestUrl(writer), awaitingAnswerAt: new Date() } })
  host.state.pull.state = 'closed'
  host.state.pull.merged = true
  host.state.mergeCommit = HEAD
  await sweep()
  const previous = await db.devTicketWriter.findUniqueOrThrow({ where: { id: writer.id } })
  assert.equal((previous.feedbackState as { mergeWake?: string }).mergeWake, HEAD)
  await db.$executeRaw`UPDATE dev_ticket_writers SET feedback_state = feedback_state - 'mergeWake',
      released_at = now(), withdrawn_at = now() WHERE id = ${writer.id}::uuid`
  await db.agentReminder.updateMany({ where: { workId: work.id }, data: { note: 'Check again in one hour' } })
  await sweep()
  const reminder = await db.agentReminder.findFirstOrThrow({ where: { workId: work.id, status: 'pending' } })
  assert.ok(reminder.note?.includes(HEAD))
  assert.equal(notices.length, 0)
  const retired = await readWriter(db, writer.id)
  assert.ok(retired)
  const remote = deps()
  const settle = () => settleMergedWriter(db, retired, link, remote.resolver, remote.connect, remote.routes())
  assert.equal(await settle(), false, 'do not touch a thread somebody reopened')
  transport.stopped = true
  const where = { id: link.id }
  const claim = new Date(Date.now() - 1_000)
  await db.devThreadLink.update({ where, data: { lastCheckedAt: claim, updatedAt: link.updatedAt,
    organizeState: { archived: true, settled: false, pinned: true } } })
  assert.equal(await settle(), true)
  const closed = await db.devThreadLink.findUniqueOrThrow({ where })
  assert.ok(closed.lastCheckedAt && closed.lastCheckedAt > claim)
  assert.equal(closed.title, link.title)
  const saved = DevSessionOrganizeStateSchema.parse(closed.organizeState)
  assert.ok(saved.archived && saved.archivedAt && saved.settled)
  assert.equal(saved.pinned, true, 'cleanup preserves unrelated organization fields')
  await saveClosureObservation(db, link, { lastCheckedAt: claim, organizeState: {
    archived: true, archivedAt: null, settled: false, settledAt: null,
    snoozed: false, snoozedUntil: null, group: null } })
  const after = await db.devThreadLink.findUniqueOrThrow({ where })
  assert.deepEqual(after.organizeState, closed.organizeState, 'a late older read cannot undo settlement')
  assert.deepEqual(after.lastCheckedAt, closed.lastCheckedAt)
  assert.equal(await settle(), false, 'settled once')
})
