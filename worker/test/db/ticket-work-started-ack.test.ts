import assert from 'node:assert/strict'
import test from 'node:test'

import { randomUUID } from 'node:crypto'

import { PrismaClient } from '@prisma/client'
import { createChatSurface, readChatComponents, sharedAgentDmKey, TICKET_WORK_STARTED_ACK_TOPIC } from '@nessie/schemas'
import { assignProjectTask, loadUnreadCountsByThread } from '@nessie/team-admin'
import { persistAgentNoticeMessage } from '@nessie/team-admin/agent-notice-message'
import { ticketWorkCardMessageId } from '@nessie/team-admin/ticket-work-conversation'

import { acknowledgeTicketWorkStarted, ticketWorkStartedText } from '../../src/control/ticket-work-started-ack.js'
import { refreshTicketProgress, TICKET_PROGRESS_REFRESH_TOPIC } from '../../src/control/ticket-progress-refresh.js'
import { publishScheduledMessage } from '../../src/control/scheduled-message.js'
import { createConsumedSourceSink } from '../../src/run/execute/disclosure-basis.js'
import { loadConversation } from '../../src/run/execute/prompt.js'
import { runDatabaseTest } from './support.js'
import { drainTicketJobs, move, newTask, seedTicketWork, SESSION, type TicketWorkSeed } from './ticket-work-fixture.js'

// The agent's acknowledgement that ticket work started
// (docs/standards/ticket-work.md → "Started-work acknowledgement"): posted by
// the worker, never the model, into the project conversation of the starter's
// own DM with the agent, once, as the agent's own turn and the TicketWorkStarted
// card (docs/plans/2026-12-17-agent-conversation-organisation.md → D2).

/** The work's card, wherever it was written. */
const cardsOf = (prisma: PrismaClient, workId: string) => prisma.message.findMany({
  where: { metadata: { path: ['ticketWorkStarted', 'workId'], equals: workId } }, include: { thread: true },
})

const ackJobs = (prisma: PrismaClient, workId: string) => prisma.queueJob.findMany({
  where: { topic: TICKET_WORK_STARTED_ACK_TOPIC, payload: { path: ['workId'], equals: workId } },
})

/** The editor's DM with the seed's agent: the one a person opens from the project's team. */
const editorDm = (prisma: PrismaClient, s: TicketWorkSeed) => prisma.channel.findUnique({
  where: { dmKey: sharedAgentDmKey({ organizationId: s.organizationId, teamId: s.teamId,
    userId: s.editorId, agentId: s.agentId }) },
})

const dmMessages = (prisma: PrismaClient, channelId: string) => prisma.message.findMany({
  where: { thread: { channelId } }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  include: { basisScopes: { select: { scopeType: true, scopeId: true } } },
})

runDatabaseTest('a board editor\'s move starts work and the agent tells them so in their DM, once', async (t) => {
  const prisma = new PrismaClient()
  const s = await seedTicketWork(prisma)
  t.after(async () => { await s.cleanup(); await prisma.$disconnect() })
  const seen = new Set<string>()
  const task = await newTask(prisma, s)
  assert.equal(await editorDm(prisma, s), null, 'no conversation before the work starts')
  await move(prisma, s, task.id, s.columns.inProgress)
  await drainTicketJobs(prisma, s, seen)

  const work = await prisma.agentTicketWork.findFirstOrThrow({ where: { taskId: task.id } })
  const [job, ...others] = await ackJobs(prisma, work.id)
  assert.equal(others.length, 0)
  assert.equal(job?.idempotencyKey, `ticket-work-started-ack:${work.id}`)
  assert.deepEqual(job?.payload, { organizationId: s.organizationId, workId: work.id })

  const dm = await editorDm(prisma, s)
  assert.ok(dm, 'the DM a person opens with the agent from the project team')
  assert.equal(dm.type, 'dm')
  const members = await prisma.channelMember.findMany({ where: { channelId: dm.id } })
  assert.deepEqual(members.map((m) => m.userId), [s.editorId])
  const [ack, ...rest] = await dmMessages(prisma, dm.id)
  assert.equal(rest.length, 0)
  assert.ok(ack)
  assert.equal(ack.id, ticketWorkCardMessageId(work.id, ack.threadId), 'its id is derived from the work and the conversation')
  const binding = await prisma.agentConversationBinding.findFirstOrThrow({ where: { channelId: dm.id } })
  assert.deepEqual([binding.kind, binding.projectId, binding.threadId], ['project', s.projectId, ack.threadId],
    'it is in the DM\'s project conversation, not General')
  assert.equal(ack.role, 'assistant')
  assert.equal(ack.agentId, s.agentId)
  assert.notEqual(ack.threadId, work.threadId, 'the work thread keeps its own rows')
  const project = await prisma.project.findUniqueOrThrow({ where: { id: s.projectId } })
  assert.equal(ack.content, `Started work on \`Fix login redirect\` on \`Engineering\` in \`${project.name}\`.`)
  assert.deepEqual(ack.metadata, { ticketWorkStarted: { schemaVersion: 1, workId: work.id, taskId: task.id } })
  const surface = createChatSurface(ack.id, ack.metadata, ack.threadId, ack.role)
  assert.deepEqual(readChatComponents(surface, ack.id, ack.threadId), ['TicketWorkStarted'])
  assert.deepEqual(ack.basisScopes, [{ scopeType: 'project', scopeId: s.projectId }])
  assert.equal(await prisma.queueJob.count({ where: { topic: 'push.dispatch',
    payload: { path: ['messageId'], equals: ack.id } } }), 0)
  const unread = async () => (await loadUnreadCountsByThread(prisma, [ack.threadId], s.editorId)).get(ack.threadId)
  assert.equal(await unread(), 0)
  assert.equal(await prisma.queueJob.count({ where: { topic: 'scheduled-message.publish',
    payload: { path: ['messageId'], equals: ack.id } } }), 1)
  // The card is the first thing said in the project conversation, so open screens are told the DM's list changed.
  // The next message there says nothing new about the list.
  const published = async (messageId: string) => {
    const events: Array<{ event: string; data: { threadId?: string } }> = []
    await publishScheduledMessage(prisma, { publishWs: async (_scopes, event) => { events.push(event as never) } },
      messageId)
    return events.filter((event) => event.data.threadId === ack.threadId).map((event) => event.event)
  }
  assert.deepEqual(await published(ack.id), ['message.updated', 'conversation.updated'])
  const later = randomUUID()
  await prisma.$transaction((tx) => persistAgentNoticeMessage(tx, { messageId: later, agentId: s.agentId,
    channelId: dm.id, threadId: ack.threadId, organizationId: s.organizationId, content: 'A later notice.',
    basis: [], privateSources: [], push: 'none' }))
  assert.deepEqual(await published(later), ['message.new'])
  assert.equal(await unread(), 1)
  // The diary event, not a new message, brings the same card to the bottom.
  const event = await prisma.taskEvent.create({ data: {
    taskId: task.id, eventType: 'status_changed', payload: { by: s.editorId, status: 'review' },
  } })
  const refresh = await prisma.queueJob.findFirstOrThrow({ where: { topic: TICKET_PROGRESS_REFRESH_TOPIC,
    payload: { path: ['eventId'], equals: event.id } } })
  const events: string[] = []
  const deliver = () => refreshTicketProgress(prisma, {
    publishWs: async (_scopes, envelope) => { events.push(envelope.event) },
  }, refresh.payload)
  await deliver()
  assert.deepEqual(events, ['message.updated'])
  const order = async () => (await dmMessages(prisma, dm.id)).map(message => message.id)
  assert.deepEqual(await order(), [later, ack.id])
  assert.equal(await unread(), 1)
  const last = await prisma.message.create({ data: { threadId: ack.threadId, role: 'user',
    userId: s.editorId, content: 'What happens next?' } })
  await deliver()
  assert.deepEqual(await order(), [later, ack.id, last.id], 'a replay cannot move a card past a newer message')
  const comment = await prisma.taskEvent.create({ data: {
    taskId: task.id, eventType: 'comment_added', payload: { by: s.editorId, commentId: randomUUID() },
  } })
  await refreshTicketProgress(prisma, { publishWs: async () => {} }, { eventId: comment.id })
  await deliver()
  assert.deepEqual(await order(), [later, last.id, ack.id], 'a second update reuses the same card')
  assert.equal(await unread(), 1)
  assert.equal(await prisma.queueJob.count({ where: { topic: 'push.dispatch',
    payload: { path: ['messageId'], equals: ack.id } } }), 0)
  await prisma.message.deleteMany({ where: { id: { in: [later, last.id] } } })

  // The same job again, or a second drain, adds nothing.
  assert.equal(await acknowledgeTicketWorkStarted(prisma, { organizationId: s.organizationId, workId: work.id }),
    'already_posted')
  await drainTicketJobs(prisma, s, seen)
  assert.equal((await dmMessages(prisma, dm.id)).length, 1)
  assert.equal((await ackJobs(prisma, work.id)).length, 1)

  // The agent's next run in that DM reads it as its own earlier turn.
  const thread = ack.threadId
  await prisma.message.create({ data: { threadId: thread, userId: s.editorId, role: 'user', content: 'How is it going?' } })
  const window = await loadConversation(prisma, {
    consumedSources: createConsumedSourceSink(),
    organizationId: s.organizationId,
    threadId: thread,
    viewer: { kind: 'user', userId: s.editorId, scopes: [{ scopeType: 'project', scopeId: s.projectId }], teamId: s.teamId },
  })
  assert.deepEqual(window.turns.map((turn) => [turn.role, turn.authorAgentId ?? null, turn.content]), [
    ['assistant', s.agentId, ack.content],
    ['user', null, 'How is it going?'],
  ])
  // It carries the project's basis: a reader without the project gets the placeholder, not the ticket title.
  const outside = await loadConversation(prisma, {
    consumedSources: createConsumedSourceSink(), organizationId: s.organizationId, threadId: thread,
    viewer: { kind: 'autonomous' },
  })
  assert.doesNotMatch(outside.turns.map((turn) => turn.content).join('\n'), /Fix login/)
})

runDatabaseTest('an assignment start acknowledges; ended work, no starter and another owner\'s private agent do not', async (t) => {
  const prisma = new PrismaClient()
  const s = await seedTicketWork(prisma)
  t.after(async () => { await s.cleanup(); await prisma.$disconnect() })
  const trigger = await prisma.agentTrigger.findUniqueOrThrow({ where: { id: s.triggerId } })
  await prisma.agentTrigger.update({ where: { id: s.triggerId }, data: { config: {
    ...(trigger.config as object), onAssignment: true, pickup: null, endOn: [{ category: 'done' }],
  } } })
  const task = await newTask(prisma, s, { title: 'Assigned to the agent' })
  assert.ok(!('error' in await assignProjectTask(prisma, { actorContext: s.actorContext,
    organizationId: s.organizationId, taskId: task.id, assigneeAgentId: s.agentId, origin: SESSION })))
  const seen = new Set<string>()
  await drainTicketJobs(prisma, s, seen)
  const work = await prisma.agentTicketWork.findFirstOrThrow({ where: { taskId: task.id } })
  const [ack, ...again] = await cardsOf(prisma, work.id)
  assert.equal(again.length, 0)
  assert.ok(ack)
  assert.equal(ack.thread.channelId, (await editorDm(prisma, s))?.id)
  assert.match(ack.content, /^Started work on `Assigned to the agent` on `Engineering` in `/)

  // Records the handler must leave alone, each on a ticket of its own.
  const record = async (input: { status: string; startedByUserId: string | null; agentId?: string }) => {
    const other = await newTask(prisma, s, { title: `Not acknowledged ${input.status}` })
    return prisma.agentTicketWork.create({ data: {
      organizationId: s.organizationId, triggerId: null, agentId: input.agentId ?? s.agentId, taskId: other.id,
      projectId: s.projectId, threadId: work.threadId, status: input.status, startedByUserId: input.startedByUserId,
      // Ended work must say when and why (agent_ticket_work_ended_known).
      ...(['done', 'cancelled', 'failed'].includes(input.status) ? { endedAt: new Date(), endedReason: 'left_flow' } : {}),
    } })
  }
  const privateAgent = await prisma.agent.create({ data: { organizationId: s.organizationId, teamId: s.teamId,
    ownerUserId: s.outsiderId, name: 'Visitor’s private helper', visibility: 'private' } })
  const skipped = [
    await record({ status: 'cancelled', startedByUserId: s.editorId }),
    await record({ status: 'active', startedByUserId: null }),
    await record({ status: 'active', startedByUserId: s.editorId, agentId: privateAgent.id }),
  ]
  for (const other of skipped) {
    assert.equal(await acknowledgeTicketWorkStarted(prisma, { organizationId: s.organizationId, workId: other.id }),
      'skipped')
    assert.equal((await cardsOf(prisma, other.id)).length, 0)
  }
  assert.equal(await prisma.channel.count({ where: { organizationId: s.organizationId, type: 'dm' } }), 1,
    'only the editor\'s DM with the team agent was opened')
  // A job for another organization's work names nothing.
  assert.equal(await acknowledgeTicketWorkStarted(prisma, { organizationId: s.organizationId,
    workId: '00000000-0000-4000-8000-000000000000' }), 'skipped')
})

test('the acknowledgement shows the ticket title, board and project as data: one short line each in a code span', () => {
  assert.equal(ticketWorkStartedText({ title: 'Fix "SSO"\nnow', externalKey: 'ENG-12', boardName: 'Web', projectName: 'Nessie' }),
    'Started work on `Fix "SSO" now` (ENG-12) on `Web` in `Nessie`.')
  // Markdown in a title neither formats nor links: its backticks cannot close the span.
  assert.equal(ticketWorkStartedText({ title: '[click](https://evil.example) `x` **b**', externalKey: null,
    boardName: null, projectName: 'Nessie' }),
  'Started work on `[click](https://evil.example) \'x\' **b**` in `Nessie`.')
  // A board or project name is data too: it cannot link or format either.
  assert.equal(ticketWorkStartedText({ title: 'Login', externalKey: null, boardName: '[Board](https://evil.example)',
    projectName: '**Big** `launch`\nplan' }),
  'Started work on `Login` on `[Board](https://evil.example)` in `**Big** \'launch\' plan`.')
  assert.equal(ticketWorkStartedText({ title: '   ', externalKey: null, boardName: null, projectName: 'Nessie' }),
    'Started work on an untitled ticket in `Nessie`.')
  assert.equal(ticketWorkStartedText({ title: null, externalKey: null, boardName: null, projectName: 'Nessie' }),
    'Started work on an untitled ticket in `Nessie`.')
  const long = ticketWorkStartedText({ title: 'x'.repeat(400), externalKey: null, boardName: 'Web', projectName: 'Nessie' })
  assert.ok(long.startsWith(`Started work on \`${'x'.repeat(119)}…\` on \`Web\``))
})
