import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { PrismaClient } from '@prisma/client'
import { recordManualStartDelivery } from '@nessie/db'
import { enqueueTicketWorkThreadMessage, ensureDefaultThread, ensurePrivateAgentHome } from '@nessie/team-admin'
import {
  AuthorizedActionContextSchema, PERSON_MESSAGE_AUTHORSHIP, RunExecuteJobPayloadSchema,
  TICKET_WORK_THREAD_MESSAGE_TOPIC, type AuthorizedActionContext,
} from '@nessie/schemas'

import { recordHandledChatIngress } from '../../test-harness/handled-chat-ingress.js'
import { prepareLocalFixtureActor } from '../../test-harness/local-human-authority.js'
import { runAgentConversationSendTool } from '../../src/run/pa-tools/agent-conversation-send.js'
import { runSendMessageTool } from '../../src/run/pa-tools/message-delivery.js'
import { createConsumedSourceSink } from '../../src/run/execute/disclosure-basis.js'
import { persistResolvedReplyAnchor, resolveReplyRootMessageId } from '../../src/run/execute/reply-placement.js'
import type { BuiltinToolRuntimeContext } from '../../src/run/tool-types.js'
import { runDatabaseTest } from './support.js'
import { drainTicketJobs, finishRuns, move, newTask, seedTicketWork, type TicketWorkSeed } from './ticket-work-fixture.js'

// A person's steer into a ticket's work thread from a run, through its one
// writer (docs/plans/2026-12-17-agent-conversation-organisation.md → D2
// "Answering"): `agent_conversation_send` and `send_message` alike pass on the
// message the person typed on their own live turn, word for word, as a plain
// steer by them that names its work record — only while they can edit the
// board, only inside a card's exchange to that card's work, and only when it
// would wake the work. One steer per message and workspace: a retry or a
// Restart the person pressed answers with the first, unless the message was
// edited since. Everything else is refused with nothing written.
//
// Every turn is admitted as chat ingress admits it (`recordHandledChatIngress`:
// a manual trigger and a `conversation_message` delivery naming the message
// and its sender), every Restart as `POST /api/runs/:id/restart` admits it
// (a `run_restart` delivery naming who pressed it), and every anchor is
// resolved and persisted as run setup does.

/** A conversation the person talks to an agent in. */
type Room = { agentId: string; channelId: string; threadId: string; projectId: string | null }

type Turn = Room & { context: BuiltinToolRuntimeContext; messageId: string; runId: string; userId: string;
  actorContext: AuthorizedActionContext }

const rawActor = (s: TicketWorkSeed, userId: string, room: Room) => AuthorizedActionContextSchema.parse({
  actor: { actorId: userId, actorType: 'user', roles: ['member'] },
  actionContext: { agentId: room.agentId, channelId: room.channelId, effectiveUserId: userId, requestId: randomUUID(),
    teamId: s.teamId, threadId: room.threadId },
  tenant: { channelId: room.channelId, organizationId: s.organizationId, teamId: s.teamId },
})

/** The tools' view of a run: the person whose turn is open, and who pressed Restart if anyone did. */
const toolContext = (prisma: PrismaClient, s: TicketWorkSeed, turn: Omit<Turn, 'context'>,
  resumedByUserId?: string): BuiltinToolRuntimeContext => {
  // The person's own turn is open on the run, as `openRunRequestedReads` opens it.
  const consumedSources = createConsumedSourceSink()
  consumedSources.openRequestedReads({ messageId: turn.messageId, scopeKeys: new Set(), userId: turn.userId })
  return {
    actorContext: turn.actorContext,
    agentId: turn.agentId,
    agentKind: 'shared',
    channel: { id: turn.channelId, organizationId: s.organizationId, projectId: turn.projectId },
    consumedSources,
    ledgerIdentity: null,
    prisma,
    realtimeTransport: { publishWs: async () => undefined },
    run: { id: turn.runId, interactive: true, messageId: turn.messageId, threadId: turn.threadId,
      ...(resumedByUserId ? { resumedByUserId } : {}) },
    runContext: {},
    toolCallId: randomUUID(),
  } as unknown as BuiltinToolRuntimeContext
}

/**
 * The person types a message in `room` and the run it starts is running.
 * `admit: false` leaves it without chat ingress: automation's shape.
 */
const typedTurn = async (prisma: PrismaClient, s: TicketWorkSeed, room: Room, input: {
  words: string
  userId?: string
  /** The card or message the person replied under. */
  rootMessageId?: string
  /** An earlier exchange Jev placed a top-level message's answer under. */
  earlierThreadRoot?: string
  restricted?: boolean
  admit?: boolean
}): Promise<Turn> => {
  const userId = input.userId ?? s.editorId
  const message = await prisma.message.create({ data: {
    threadId: room.threadId, role: 'user', userId, content: input.words,
    metadata: { authorship: PERSON_MESSAGE_AUTHORSHIP }, rootMessageId: input.rootMessageId ?? null,
  }, select: { id: true, rootMessageId: true } })
  if (input.restricted) {
    await prisma.messageBasisScope.create({ data: { messageId: message.id, organizationId: s.organizationId,
      scopeType: 'project', scopeId: randomUUID() } })
  }
  const run = await prisma.run.create({ data: { agentId: room.agentId, threadId: room.threadId, status: 'running',
    triggerMessageId: message.id } })
  const task = await prisma.task.create({ data: { agentId: room.agentId, organizationId: s.organizationId,
    runId: run.id, title: `run ${run.id.slice(0, 8)}` } })
  const admit = input.admit ?? true
  const actorContext = admit
    ? await prepareLocalFixtureActor(prisma, rawActor(s, userId, room))
    : rawActor(s, userId, room)
  if (admit) {
    const payload = RunExecuteJobPayloadSchema.parse({ actorContext, agentId: room.agentId, interactive: true,
      messageId: message.id, runId: run.id, taskId: task.id, threadId: room.threadId })
    await prisma.$transaction((tx) => recordHandledChatIngress(tx, payload, room.channelId, input.words))
  }
  await persistResolvedReplyAnchor(prisma, run.id, resolveReplyRootMessageId(message, null, null,
    input.earlierThreadRoot))
  const turn = { ...room, actorContext, messageId: message.id, runId: run.id, userId }
  return { ...turn, context: toolContext(prisma, s, turn) }
}

/**
 * Restart pressed on a finished turn, as `restartRun` admits it: a
 * `run_restart` receipt by the presser naming the run it replays, and a new
 * run of the same message keeping its anchor. `claimedPresser` is who the
 * queued job says pressed it.
 */
const restartOf = async (prisma: PrismaClient, s: TicketWorkSeed, turn: Turn, presserId: string,
  claimedPresser = presserId): Promise<Turn> => {
  const original = await prisma.run.update({ where: { id: turn.runId }, data: { status: 'completed' } })
  const presser = await prepareLocalFixtureActor(prisma, rawActor(s, presserId, turn))
  const successorId = randomUUID()
  const receipt = await prisma.$transaction((tx) => recordManualStartDelivery(tx, presser,
    { agentId: turn.agentId }, { kind: 'run_restart', actionKey: successorId, subjectId: turn.runId }))
  await prisma.run.create({ data: { id: successorId, triggerDeliveryId: receipt.triggerDeliveryId,
    agentId: turn.agentId, threadId: turn.threadId, status: 'running', triggerMessageId: turn.messageId,
    restartOfRunId: turn.runId, replyRootMessageId: original.replyRootMessageId } })
  const next = { ...turn, runId: successorId }
  return { ...next, context: toolContext(prisma, s, next, claimedPresser) }
}

/** The work's "Started work" card, as the started job wrote it, and the conversation it is in. */
const cardOf = async (prisma: PrismaClient, workId: string) => {
  const card = await prisma.message.findFirstOrThrow({
    where: { metadata: { path: ['ticketWorkStarted', 'workId'], equals: workId } },
    select: { id: true, threadId: true, agentId: true, thread: { select: { channel: { select: {
      id: true, projectId: true } } } } },
  })
  const room: Room = { agentId: card.agentId!, channelId: card.thread.channel.id, threadId: card.threadId,
    projectId: card.thread.channel.projectId }
  return { id: card.id, room }
}

const userRows = (prisma: PrismaClient, threadId: string) =>
  prisma.message.findMany({ where: { threadId, role: 'user' }, orderBy: { createdAt: 'asc' } })

const send = (turn: Turn, conversation: string) =>
  runAgentConversationSendTool(turn.context, { conversation, message: 'model words, never used' })

/** Ticket work started by the editor moving it, with its card in the editor's DM with the agent. */
const startedWork = async (prisma: PrismaClient, s: TicketWorkSeed, seen: Set<string>, title: string) => {
  const task = await newTask(prisma, s, { title })
  await move(prisma, s, task.id, s.columns.inProgress)
  await drainTicketJobs(prisma, s, seen)
  const work = await prisma.agentTicketWork.findFirstOrThrow({ where: { triggerId: s.triggerId, taskId: task.id } })
  await finishRuns(prisma, work.threadId)
  return { work, card: await cardOf(prisma, work.id) }
}

/** A second editor of the board, in the same team. */
const colleagueOf = async (prisma: PrismaClient, s: TicketWorkSeed) => {
  const user = await prisma.user.create({ data: { displayName: 'Colleague',
    email: `ticket-work-colleague-${randomUUID()}@example.test` } })
  await prisma.organizationMember.create({ data: { organizationId: s.organizationId, userId: user.id, role: 'member' } })
  await prisma.teamMember.create({ data: { teamId: s.teamId, userId: user.id } })
  await prisma.projectMember.create({ data: { projectId: s.projectId, userId: user.id } })
  return user.id
}

const NOT_OWN = /Only a message the person typed to you on their own turn/
const WROTE_AGAIN = /wrote to you more than once in this turn.*Ask them which one to pass on, or point them to the ticket/
const EDITED = /An earlier version of their message was already passed on.*correction belongs on the ticket/

runDatabaseTest('the person\'s own typed message is their steer, from a shared agent\'s DM and a private agent\'s home; '
  + 'the model\'s words never are', async (t) => {
  const prisma = new PrismaClient()
  const s = await seedTicketWork(prisma)
  t.after(async () => { await s.cleanup(); await prisma.$disconnect() })
  const seen = new Set<string>()
  const { work, card } = await startedWork(prisma, s, seen, 'Staging deploy')

  // In the shared agent's DM, a reply under the card. send_message with words the model wrote: refused.
  const reworded = await typedTurn(prisma, s, card.room, { words: 'jo, pouzij staging url pls', rootMessageId: card.id })
  const refused = await runSendMessageTool(reworded.context, { threadId: work.threadId, content: 'Use the staging URL.' })
  assert.match(refused.outputPreview, /^Nothing was sent\. .*word for word/)
  assert.equal((await userRows(prisma, work.threadId)).length, 0)

  // The same turn through agent_conversation_send: the person's words, as theirs.
  const sent = await send(reworded, work.threadId)
  assert.match(sent.outputPreview, /^Passed the person's message on/)
  const [steer, ...more] = await userRows(prisma, work.threadId)
  assert.equal(more.length, 0)
  assert.ok(steer)
  assert.deepEqual([steer.userId, steer.agentId, steer.content], [s.editorId, null, 'jo, pouzij staging url pls'])
  assert.deepEqual(steer.metadata, { ticketWorkSteer: true, ticketWorkSteerWorkId: work.id })
  assert.equal(await prisma.messageBasisScope.count({ where: { messageId: steer.id } }), 0, 'no run lineage, no stamp')
  assert.equal(await prisma.queueJob.count({ where: { topic: TICKET_WORK_THREAD_MESSAGE_TOPIC,
    payload: { path: ['messageId'], equals: steer.id } } }), 1)
  // A retried tool call writes nothing more.
  assert.match((await send(reworded, work.threadId)).outputPreview, /^Passed/)
  assert.equal((await userRows(prisma, work.threadId)).length, 1)

  // In the editor's private agent's home, a top-level message with exactly the typed words, through send_message.
  const helper = await prisma.agent.create({ data: { organizationId: s.organizationId, teamId: s.teamId,
    ownerUserId: s.editorId, name: 'Ondrej’s helper', visibility: 'private' } })
  const homeId = await ensurePrivateAgentHome(prisma, { agentId: helper.id, label: helper.name,
    organizationId: s.organizationId, ownerUserId: s.editorId, teamId: s.teamId })
  const home: Room = { agentId: helper.id, channelId: homeId, threadId: await ensureDefaultThread(prisma, homeId),
    projectId: s.projectId }
  const exact = await typedTurn(prisma, s, home, { words: 'Use the staging URL.' })
  assert.match((await runSendMessageTool(exact.context, { threadId: work.threadId, content: 'Use the staging URL.' }))
    .outputPreview, /^Passed/)
  assert.equal((await userRows(prisma, work.threadId)).length, 2)

  await drainTicketJobs(prisma, s, seen)
  const delivery = await prisma.agentTriggerDelivery.findUniqueOrThrow({
    where: { triggerId_dedupeKey: { triggerId: s.triggerId, dedupeKey: `thread:${s.triggerId}:${steer.id}` } },
  })
  assert.equal(delivery.status, 'delivered')
  assert.equal((delivery.payload as { wakeReason?: string }).wakeReason, 'thread_message')
})

runDatabaseTest('a steer is refused for automation, another message\'s delivery, a non-editor, withdrawn rights, '
  + 'restricted words, a non-live run, a second message, another exchange and finished work', async (t) => {
  const prisma = new PrismaClient()
  const s = await seedTicketWork(prisma)
  t.after(async () => { await s.cleanup(); await prisma.$disconnect() })
  const seen = new Set<string>()
  const login = await startedWork(prisma, s, seen, 'Login')
  const invoices = await startedWork(prisma, s, seen, 'Invoices')
  const dm = login.card.room
  assert.equal(invoices.card.room.threadId, dm.threadId, 'both cards are in the project conversation of the DM')
  const refusedWith = async (turn: Turn, threadId: string, pattern: RegExp) => {
    const before = (await userRows(prisma, threadId)).length
    assert.match((await send(turn, threadId)).outputPreview, pattern)
    assert.equal((await userRows(prisma, threadId)).length, before, 'nothing written')
  }
  const loginThread = login.work.threadId

  // Somebody outside the work's project: refused by the workspace's own admission, before any ticket is named.
  const outsider = await send(await typedTurn(prisma, s, dm, { userId: s.outsiderId, words: 'ship it', admit: false }),
    loginThread)
  assert.match(outsider.outputPreview, /unavailable/)
  assert.doesNotMatch(outsider.outputPreview, new RegExp(login.work.taskId))

  // Automation: a run a trigger's own delivery started, never a chat message's.
  const fired = await typedTurn(prisma, s, dm, { words: 'yes', admit: false })
  const fire = await prisma.agentTriggerDelivery.create({ data: { triggerId: s.triggerId,
    dedupeKey: `fire:${randomUUID()}`, status: 'delivered', deliveredAt: new Date() } })
  await prisma.run.update({ where: { id: fired.runId }, data: { triggerId: s.triggerId, triggerDeliveryId: fire.id } })
  await refusedWith(fired, loginThread, NOT_OWN)
  // A run carrying another message's chat delivery is not this message's turn (a delivery starts one run).
  const admitted = await typedTurn(prisma, s, dm, { words: 'first' })
  const borrowed = await typedTurn(prisma, s, dm, { words: 'second', admit: false })
  const admittedRun = await prisma.run.update({ where: { id: admitted.runId },
    data: { status: 'completed', triggerDeliveryId: null } })
  const admittedDelivery = await prisma.agentTriggerDelivery.findFirstOrThrow({ where: {
    triggerId: admittedRun.triggerId!, payload: { path: ['subjectId'], equals: admitted.messageId } } })
  await prisma.run.update({ where: { id: borrowed.runId },
    data: { triggerId: admittedRun.triggerId, triggerDeliveryId: admittedDelivery.id } })
  await refusedWith(borrowed, loginThread, NOT_OWN)
  // Restricted content of its own.
  await refusedWith(await typedTurn(prisma, s, dm, { words: 'use the Q3 numbers', restricted: true }),
    loginThread, /restricted content/)
  // A run that is no longer live.
  const stale = await typedTurn(prisma, s, dm, { words: 'yes' })
  await prisma.run.update({ where: { id: stale.runId }, data: { status: 'completed' } })
  await refusedWith(stale, loginThread, NOT_OWN)

  // A second message drained into the turn, or a thought steer it took: which one was meant cannot be told.
  const drained = await typedTurn(prisma, s, dm, { words: 'no wait, production' })
  const correction = await prisma.message.create({ data: { threadId: dm.threadId, role: 'user', userId: s.editorId,
    content: 'sorry, staging after all', metadata: { authorship: PERSON_MESSAGE_AUTHORSHIP } } })
  await prisma.run.update({ where: { id: drained.runId }, data: { drainedMessageIds: [correction.id] } })
  await refusedWith(drained, loginThread, WROTE_AGAIN)
  const thought = await typedTurn(prisma, s, dm, { words: 'staging' })
  await prisma.runSteeringInput.create({ data: { id: randomUUID(), runId: thought.runId, userId: s.editorId,
    content: 'actually production', takenAt: new Date() } })
  await refusedWith(thought, loginThread, WROTE_AGAIN)
  // One left unread is not part of the turn.
  const unread = await typedTurn(prisma, s, dm, { words: 'staging it is' })
  await prisma.runSteeringInput.create({ data: { id: randomUUID(), runId: unread.runId, userId: s.editorId,
    content: 'never read' } })
  assert.match((await send(unread, loginThread)).outputPreview, /^Passed/)

  // Under the invoice ticket's card, the login ticket is not this exchange's: a reply, or a top-level
  // message Jev placed under that card.
  await refusedWith(await typedTurn(prisma, s, dm, { words: 'yes, go ahead', rootMessageId: invoices.card.id }),
    loginThread, /only that ticket's work/)
  await refusedWith(await typedTurn(prisma, s, dm, { words: 'yes, go ahead',
    earlierThreadRoot: invoices.card.id }), loginThread, /only that ticket's work/)
  // A reply whose own root disagrees with the run's anchor is in no exchange the run answers.
  const crossed = await typedTurn(prisma, s, dm, { words: 'yes', rootMessageId: invoices.card.id })
  await prisma.run.update({ where: { id: crossed.runId }, data: { replyRootMessageId: login.card.id } })
  await refusedWith(crossed, invoices.work.threadId, /not in the exchange this turn answers/)
  // A card deleted after the reply: where it belongs can no longer be told.
  const orphan = await typedTurn(prisma, s, dm, { words: 'yes', rootMessageId: invoices.card.id })
  await prisma.message.update({ where: { id: invoices.card.id }, data: { deletedAt: new Date() } })
  await refusedWith(orphan, invoices.work.threadId, /answered under is gone/)

  // Rights withdrawn: the editor leaves the project.
  await prisma.projectMember.delete({ where: { projectId_userId: { projectId: s.projectId, userId: s.editorId } } })
  await refusedWith(await typedTurn(prisma, s, dm, { words: 'yes' }), loginThread, /unavailable/)
  await prisma.projectMember.create({ data: { projectId: s.projectId, userId: s.editorId } })

  // Finished work under its card: the ticket comes back with new work in the
  // same thread, and an answer for the old work wakes nothing.
  await prisma.agentTicketWork.update({ where: { id: login.work.id }, data: { status: 'done', endedAt: new Date(),
    endedReason: 'left_flow' } })
  await prisma.agentTicketWork.create({ data: { organizationId: s.organizationId, triggerId: s.triggerId,
    agentId: s.agentId, taskId: login.work.taskId, projectId: s.projectId, threadId: loginThread, status: 'active' } })
  await refusedWith(await typedTurn(prisma, s, dm, { words: 'sure', rootMessageId: login.card.id }),
    loginThread, /has ended/)
  // And a steer naming the ended record, however it was written, is skipped at dispatch.
  const late = await prisma.message.create({ data: { threadId: loginThread, role: 'user', userId: s.editorId,
    content: 'sure', metadata: { ticketWorkSteer: true, ticketWorkSteerWorkId: login.work.id } } })
  await enqueueTicketWorkThreadMessage(prisma, { organizationId: s.organizationId, messageId: late.id })
  await drainTicketJobs(prisma, s, seen)
  const delivery = await prisma.agentTriggerDelivery.findUniqueOrThrow({
    where: { triggerId_dedupeKey: { triggerId: s.triggerId, dedupeKey: `thread:${s.triggerId}:${late.id}` } },
  })
  assert.equal(delivery.status, 'skipped')
})

runDatabaseTest('a Restart the person pressed answers with its first steer; an edit since, another presser or an '
  + 'earlier run\'s second message is refused', async (t) => {
  const prisma = new PrismaClient()
  const s = await seedTicketWork(prisma)
  const colleague = await colleagueOf(prisma, s)
  t.after(async () => {
    await s.cleanup()
    await prisma.user.deleteMany({ where: { id: colleague } })
    await prisma.$disconnect()
  })
  const seen = new Set<string>()
  const { work, card } = await startedWork(prisma, s, seen, 'Staging deploy')
  const rows = async () => (await userRows(prisma, work.threadId)).length

  const turn = await typedTurn(prisma, s, card.room, { words: 'staging, please', rootMessageId: card.id })
  assert.match((await send(turn, work.threadId)).outputPreview, /^Passed/)
  assert.equal(await rows(), 1)

  // The person restarts the turn: the new run of the same message finds the steer it already wrote.
  const restarted = await restartOf(prisma, s, turn, s.editorId)
  assert.match((await send(restarted, work.threadId)).outputPreview, /^Passed/)
  assert.equal(await rows(), 1, 'nothing written twice')
  // They edit the message, then the turn runs again: the correction belongs on the ticket.
  await prisma.message.update({ where: { id: turn.messageId }, data: { content: 'production, please' } })
  assert.match((await send(restarted, work.threadId)).outputPreview, EDITED)
  // Deleted is no different.
  await prisma.message.update({ where: { id: turn.messageId }, data: { deletedAt: new Date() } })
  assert.match((await send(restarted, work.threadId)).outputPreview, EDITED)
  assert.equal(await rows(), 1)

  // Somebody else pressed Restart, whatever the queued job claims: not the person's turn.
  const second = await typedTurn(prisma, s, card.room, { words: 'and the logs', rootMessageId: card.id })
  const forged = await restartOf(prisma, s, second, colleague, s.editorId)
  assert.match((await send(forged, work.threadId)).outputPreview, NOT_OWN)
  const third = await typedTurn(prisma, s, card.room, { words: 'and the metrics', rootMessageId: card.id })
  assert.match((await send(await restartOf(prisma, s, third, colleague), work.threadId)).outputPreview, NOT_OWN)
  assert.equal(await rows(), 1)

  // The turn's earlier run took a second message or a thought steer: its Restart still holds both.
  const drained = await typedTurn(prisma, s, card.room, { words: 'staging', rootMessageId: card.id })
  const more = await prisma.message.create({ data: { threadId: card.room.threadId, role: 'user', userId: s.editorId,
    content: 'no, production', rootMessageId: card.id, metadata: { authorship: PERSON_MESSAGE_AUTHORSHIP } } })
  await prisma.run.update({ where: { id: drained.runId }, data: { drainedMessageIds: [more.id] } })
  assert.match((await send(await restartOf(prisma, s, drained, s.editorId), work.threadId)).outputPreview, WROTE_AGAIN)
  const thought = await typedTurn(prisma, s, card.room, { words: 'staging', rootMessageId: card.id })
  await prisma.runSteeringInput.create({ data: { id: randomUUID(), runId: thought.runId, userId: s.editorId,
    content: 'no, production', takenAt: new Date() } })
  assert.match((await send(await restartOf(prisma, s, thought, s.editorId), work.threadId)).outputPreview, WROTE_AGAIN)
  assert.equal(await rows(), 1)
})
