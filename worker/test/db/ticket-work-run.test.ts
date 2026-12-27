import assert from 'node:assert/strict'
import type { TestContext } from 'node:test'
import { randomUUID } from 'node:crypto'

import type { MockScenario } from '@nessie/mock-llm'
import { RunCompletionFollowupJobPayloadSchema, TICKET_PROGRESS_RULE,
  readPostedByRunId, readTaskListPresentation, RunExecuteJobPayloadSchema, TICKET_WORK_PURPOSE,
  TICKET_WORK_THREAD_MESSAGE_TOPIC } from '@nessie/schemas'

import { runDatabaseTest } from './support.js'

// One `ticket.work` run end to end, through the real run executor with only
// inference pointed at the mock provider (docs/standards/ticket-work.md): a
// board editor's move starts the work, and the run it starts — run setup's
// own admission, not a hand-built tool context — comments on the ticket as
// the agent and answers in the work thread.
//
// Model config must be in place before any worker module loads, so every
// worker import is dynamic and the mock server starts first, as in
// `run-tool-effect-ledger.test.ts`.

process.env['NESSIE_MODEL_PROVIDER'] ??= 'openai'
process.env['NESSIE_MODEL_API_KEY'] ??= 'mock-token'
process.env['OPENAI_API_KEY'] ??= 'mock-token'
process.env['NESSIE_DB_URL'] ??= process.env['DATABASE_URL'] ?? ''

const IDLE = { name: 'ticket-work-idle', turns: [{ latencyMs: 0, text: 'Nothing to do.' }] }

// The scripted conversation is chosen once the ticket exists: its id is in the call.
let scenario: MockScenario | undefined
let sawRule = false

const startHarness = async (t: TestContext) => {
  const { createMockLlmServer, parseScenario } = await import('@nessie/mock-llm')
  const server = await createMockLlmServer({
    scenario: parseScenario(IDLE),
    mainScenarioResolver: ({ messages, isMain }) => {
      if (isMain && JSON.stringify(messages).includes(TICKET_PROGRESS_RULE)) sawRule = true
      return scenario
    },
  })
  const cleanup: Array<() => Promise<unknown>> = [() => server.close()]
  t.after(async () => {
    const errors: unknown[] = []
    for (const close of cleanup) {
      try { await close() } catch (error) { errors.push(error) }
    }
    if (errors.length) throw new AggregateError(errors, 'Could not release ticket fixture')
  })
  process.env['NESSIE_MODEL_BASE_URL'] = `${server.url}/v1`
  const harnessModule = await import('../../test-harness/pipeline.js')
  const pipeline = await harnessModule.startMockPipeline({ workers: 0 })
  cleanup.unshift(() => pipeline.stop())
  const runJob = await import('../../src/run/execute.js')
  const fixture = await import('./ticket-work-fixture.js')
  return { parseScenario, pipeline, runJob, fixture, cleanup }
}

runDatabaseTest('a ticket.work run comments, presents its ticket, and receives a list reply through board-editor steering', async (t) => {
  const harness = await startHarness(t)
  const { fixture, pipeline } = harness
  const prisma = pipeline.prisma
  const s = await fixture.seedTicketWork(prisma)
  harness.cleanup.unshift(() => s.cleanup())
  const task = await fixture.newTask(prisma, s)
  await prisma.agent.update({ where: { id: s.agentId },
    data: { toolPolicy: { ticket_list: true, ticket_comment_add: true } },
  })
  const seen = new Set<string>()
  await fixture.move(prisma, s, task.id, s.columns.inProgress)
  await fixture.drainTicketJobs(prisma, s, seen)
  const work = await prisma.agentTicketWork.findFirstOrThrow({ where: { triggerId: s.triggerId, taskId: task.id } })
  const run = await prisma.run.findFirstOrThrow({ where: { threadId: work.threadId } })
  const job = await prisma.queueJob.findFirstOrThrow({
    where: { topic: 'run.execute', payload: { path: ['runId'], equals: run.id } },
  })

  const card = await prisma.message.findFirstOrThrow({ where: {
    metadata: { path: ['ticketWorkStarted', 'workId'], equals: work.id },
  } })
  const published = t.mock.method(pipeline.deps.realtimeTransport, 'publishSse')
  scenario = harness.parseScenario({
    name: 'ticket-work-comment',
    turns: [
      {
        latencyMs: 0,
        text: 'Loading the ticket comment operation.',
        toolCalls: [{ toolCallId: 'ticket-work-load-1', toolName: 'tool_catalog',
          arguments: { action: 'load', operationIds: ['ticket_comment_add', 'ticket_list'] } }],
      },
      {
        latencyMs: 0,
        text: 'Taking a look.',
        toolCalls: [{
          toolCallId: 'ticket-work-comment-1',
          toolName: 'ticket_comment_add',
          arguments: { ticketId: task.id, body: 'Picked up: the redirect drops the path it was given.' },
        }],
      },
      { latencyMs: 0, toolCalls: [{ toolCallId: 'ticket-work-list-1', toolName: 'ticket_list',
        arguments: { projectId: s.projectId, present: true } }] },
      { latencyMs: 0, text: 'I commented on the ticket with what I found.' },
    ],
  })
  await harness.runJob.executeRunJob(
    pipeline.deps,
    RunExecuteJobPayloadSchema.parse(job.payload),
    { attempt: 1, maxAttempts: 3 },
  )

  assert.equal((await prisma.run.findUniqueOrThrow({ where: { id: run.id } })).status, 'completed')
  const { executeRunCompletionFollowup } = await import('../../src/run/execute/completion-followup.js')
  const finish = async (runId: string) => {
    const followup = await prisma.queueJob.findUniqueOrThrow({
      where: { idempotencyKey: `run-completion-followup:${runId}` },
    })
    await executeRunCompletionFollowup(pipeline.deps, RunCompletionFollowupJobPayloadSchema.parse(followup.payload))
  }
  await finish(run.id)
  const markers = published.mock.calls.flatMap(({ arguments: [thread, topic, body] }) => {
    if (thread !== card.threadId || topic !== 'message.reaction') return []
    const event = body as { messageId: string; emoji: string; mutation: { operation: string } }
    return event.messageId === card.id && event.emoji === '👀' ? [event.mutation.operation] : []
  })
  assert.deepEqual(markers, ['upsert', 'remove'])
  assert.equal(await prisma.messageReaction.count({ where: { messageId: card.id, emoji: '👀' } }), 0)
  // The comment is the agent's, and the history names the agent and its run.
  const comment = await prisma.taskComment.findFirstOrThrow({ where: { taskId: task.id } })
  assert.deepEqual([comment.authorAgentId, comment.authorUserId], [s.agentId, null])
  assert.equal(comment.body, 'Picked up: the redirect drops the path it was given.')
  const commented = await prisma.taskEvent.findFirstOrThrow({ where: { taskId: task.id, eventType: 'comment_added' } })
  assert.equal((commented.payload as { by?: string }).by, `agent:${s.agentId}`)
  assert.deepEqual((commented.payload as { origin?: unknown }).origin, { kind: 'agent', agentId: s.agentId, runId: run.id })

  assert.equal(sawRule, true, 'the Projects progress rule reached the model')
  assert.equal(await prisma.message.count({ where: { threadId: work.threadId, role: 'assistant',
    agentId: s.agentId, content: 'I commented on the ticket with what I found.' } }), 0,
  'a comment must not also generate a chat reply')
  const { readTicketActivity } = await import('@nessie/team-admin')
  const reader = { organizationId: s.organizationId, teamId: s.teamId, userId: s.editorId, isOrganizationAdmin: false }
  const timeline = await readTicketActivity(prisma, reader, task.id, { limit: 20 }, { timeline: true })
  const entry = timeline.entries.find(row => row.kind === 'comment_added')
  assert.equal(entry?.comment, comment.body)
  assert.deepEqual(entry?.actor, { kind: 'agent', agentId: s.agentId, name: s.agentName })
  assert.ok(timeline.entries.some(row => row.work?.eventType === 'work_started'))
  assert.deepEqual(timeline.entries.map(row => row.at), timeline.entries.map(row => row.at).sort().reverse())
  const plain = await readTicketActivity(prisma, reader, task.id, { limit: 20 })
  assert.ok(plain.entries.every(row => !row.work && !row.comment))

  const source = await prisma.message.findFirstOrThrow({ where: {
    threadId: work.threadId, agentId: s.agentId, metadata: { path: ['taskListPresentation', 'schemaVersion'], equals: 1 },
  } })
  assert.equal(readPostedByRunId(source.metadata), run.id)
  assert.ok(readTaskListPresentation(source.metadata)?.taskIds.includes(task.id))
  const { appFor } = await import('../../../api/test/agent-card-waiting-fixture.js')
  const viewer = { actorContext: s.actorContext }
  const app = appFor(prisma, viewer, [])
  harness.cleanup.unshift(() => app.close())
  const url = `/api/v1/messaging/threads/${work.threadId}/messages`
  const payload = { clientMessageId: randomUUID(), rootMessageId: source.rootMessageId ?? source.id,
    content: 'Explain its priority', ticketReference: { action: 'explain', messageId: source.id, taskIds: [task.id] } }
  const post = () => app.inject({ method: 'POST', url, payload })
  const first = await post()
  assert.equal(first.statusCode, 201, first.body)
  const receipt = first.json().data.message
  assert.equal(receipt.rootMessageId, payload.rootMessageId)
  assert.equal(receipt.metadata.ticketWorkSteer, true)
  assert.deepEqual(receipt.metadata.ticketReference, payload.ticketReference)
  const replay = await post()
  assert.equal(replay.statusCode, 200, replay.body)
  assert.equal(replay.json().data.message.id, receipt.id)
  const wakeKeys = [`orchestrate:${receipt.id}`, `${TICKET_WORK_THREAD_MESSAGE_TOPIC}:${receipt.id}`]
  const jobs = await prisma.queueJob.findMany({
    where: { idempotencyKey: { in: wakeKeys } }, select: { idempotencyKey: true },
  })
  assert.deepEqual(jobs.map(row => row.idempotencyKey), [wakeKeys[1]])
  await fixture.drainTicketJobs(prisma, s, seen)
  const delivery = await prisma.agentTriggerDelivery.findUniqueOrThrow({
    where: { triggerId_dedupeKey: { triggerId: s.triggerId, dedupeKey: `thread:${s.triggerId}:${receipt.id}` } },
    include: { run: true },
  })
  assert.equal(delivery.status, 'delivered')
  assert.equal(delivery.source, 'follow')
  assert.ok(delivery.run?.triggerMessageId)
  const kickoff = await prisma.message.findUniqueOrThrow({ where: { id: delivery.run.triggerMessageId } })
  assert.equal(kickoff.rootMessageId, payload.rootMessageId)
  assert.ok(kickoff.content.includes(`Ticket selection (explain): ${task.id}`))
  const wake = await prisma.queueJob.findFirstOrThrow({ where: {
    topic: 'run.execute', payload: { path: ['runId'], equals: delivery.run.id },
  } })
  const follow = RunExecuteJobPayloadSchema.parse(wake.payload)
  const { actorContext, interactive } = follow
  assert.deepEqual([actorContext.actor.actorType, actorContext.actor.actorId], ['agent', s.agentId])
  assert.equal(actorContext.actionContext.purpose, TICKET_WORK_PURPOSE)
  assert.equal(actorContext.actionContext.ticketWorkId, work.id)
  assert.equal(actorContext.actionContext.effectiveUserId ?? null, null)
  assert.ok(!interactive)
  const answer = 'The ticket is in progress because the login redirect is broken.'
  // The mock indexes turns by assistant messages in the supplied window, including prior replies.
  const priorAnswers = await prisma.message.count({ where: { threadId: work.threadId, role: 'assistant' } })
  scenario = harness.parseScenario({ name: 'ticket-work-explanation',
    turns: Array.from({ length: priorAnswers + 1 }, () => ({ latencyMs: 0, text: answer })) })
  await harness.runJob.executeRunJob(pipeline.deps, follow, { attempt: 1, maxAttempts: 3 })
  await finish(follow.runId)
  const explanation = await prisma.message.findFirstOrThrow({ where: {
    role: 'assistant', agentId: s.agentId, threadId: work.threadId, rootMessageId: payload.rootMessageId, content: answer,
  } })
  assert.equal(readPostedByRunId(explanation.metadata), follow.runId)

  const replayInput = { organizationId: s.organizationId, runId: delivery.run.id }
  const { continueRun } = await import('../../../api/src/services/run-continuation.js')
  const { restartRun } = await import('../../../api/src/services/runs.js')
  assert.deepEqual(await continueRun(prisma, s.actorContext, replayInput), { kind: 'not_found' })
  assert.deepEqual(await restartRun(prisma, s.actorContext, replayInput), { kind: 'not_found' })
  await prisma.teamMember.create({ data: { teamId: s.teamId, userId: s.outsiderId } })
  await prisma.projectMember.create({ data: { projectId: s.projectId, userId: s.outsiderId } })
  const { prepareLocalFixtureActor } = await import('../../test-harness/local-human-authority.js')
  viewer.actorContext = await prepareLocalFixtureActor(prisma, {
    actor: { actorId: s.outsiderId, actorType: 'user', roles: ['member'] },
    actionContext: { requestId: randomUUID(), teamId: s.teamId },
    tenant: { organizationId: s.organizationId, teamId: s.teamId },
  })
  const shortlistPayload = {
    ...payload, clientMessageId: randomUUID(), content: 'My shortlist', ticketReference: { ...payload.ticketReference, action: 'send' },
  }
  const shortlist = await app.inject({ method: 'POST', url, payload: shortlistPayload })
  assert.equal(shortlist.statusCode, 201, shortlist.body)
  await prisma.projectMember.deleteMany({ where: { projectId: s.projectId, userId: s.outsiderId } })
  assert.equal((await app.inject({ method: 'POST', url, payload: shortlistPayload })).statusCode, 403)
  await fixture.drainTicketJobs(prisma, s, seen)
  const skipped = await prisma.agentTriggerDelivery.findUniqueOrThrow({
    where: { triggerId_dedupeKey: { triggerId: s.triggerId, dedupeKey: `thread:${s.triggerId}:${shortlist.json().data.message.id}` } },
  })
  assert.deepEqual([skipped.status, skipped.errorMessage], ['skipped', 'not_board_editor'])
})
