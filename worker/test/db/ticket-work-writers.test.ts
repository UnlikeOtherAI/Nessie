import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { PrismaClient } from '@prisma/client'
import { enqueueTicketWorkThreadMessage } from '@nessie/team-admin'
import {
  PERSON_MESSAGE_AUTHORSHIP, TICKET_WORK_STARTED_METADATA_KEY, TICKET_WORK_THREAD_MESSAGE_TOPIC,
} from '@nessie/schemas'

import { runAgentConversationSendTool } from '../../src/run/pa-tools/agent-conversation-send.js'
import { runSendMessageTool } from '../../src/run/pa-tools/message-delivery.js'
import { createConsumedSourceSink } from '../../src/run/execute/disclosure-basis.js'
import type { BuiltinToolRuntimeContext } from '../../src/run/tool-types.js'
import { runDatabaseTest } from './support.js'
import {
  drainTicketJobs,
  finishRuns,
  move,
  newTask,
  seedTicketWork,
  type TicketWorkSeed,
} from './ticket-work-fixture.js'

// A person's steer into a ticket's work thread from a run, through its one
// writer (docs/plans/2026-12-17-agent-conversation-organisation.md → D2
// "Answering"): `agent_conversation_send` and `send_message` alike pass on the
// message the person typed on their own live turn, word for word, as a plain
// steer by them that names its work record — only while they can edit the
// board, only inside a card's exchange to that card's work, and only when it
// would wake the work. One steer per message and workspace: a retry or a
// restarted turn answers with the first. Everything else is refused with
// nothing written.

type Turn = { context: BuiltinToolRuntimeContext; messageId: string; runId: string }

/**
 * A live turn of the person's in a conversation with the agent: the message
 * they typed in a composer and the running run it started, as the tools see it.
 */
const liveTurn = async (prisma: PrismaClient, s: TicketWorkSeed, input: {
  userId: string
  words: string
  /** The card the person replied under: the reply is in the card's own thread. */
  card?: { id: string; threadId: string }
  restricted?: boolean
}): Promise<Turn> => {
  const threadId = input.card?.threadId ?? (await prisma.thread.create({ data: { channelId: s.channelId,
    agentId: s.agentId, startedByUserId: input.userId } })).id
  const thread = { id: threadId }
  const root = input.card?.id
  const message = await prisma.message.create({ data: {
    threadId: thread.id, role: 'user', userId: input.userId, content: input.words,
    metadata: { authorship: PERSON_MESSAGE_AUTHORSHIP },
    ...(root ? { rootMessageId: root } : {}),
  } })
  if (input.restricted) {
    await prisma.messageBasisScope.create({ data: { messageId: message.id, organizationId: s.organizationId,
      scopeType: 'project', scopeId: randomUUID() } })
  }
  const run = await prisma.run.create({ data: { agentId: s.agentId, threadId: thread.id, status: 'running',
    triggerMessageId: message.id, ...(root ? { replyRootMessageId: root } : {}) } })
  // The person's own turn is open on the run, as `openRunRequestedReads` opens it.
  const consumedSources = createConsumedSourceSink()
  consumedSources.openRequestedReads({ messageId: message.id, scopeKeys: new Set(), userId: input.userId })
  const context = {
    actorContext: {
      actor: { actorId: input.userId, actorType: 'user', roles: ['member'] },
      actionContext: { effectiveUserId: input.userId, requestId: randomUUID() },
      tenant: { organizationId: s.organizationId, teamId: s.teamId },
    },
    agentId: s.agentId,
    agentKind: 'shared',
    channel: { id: s.channelId, organizationId: s.organizationId, projectId: s.projectId },
    consumedSources,
    ledgerIdentity: null,
    prisma,
    realtimeTransport: { publishWs: async () => undefined },
    run: { id: run.id, interactive: true, messageId: message.id, threadId: thread.id },
    runContext: {},
    toolCallId: randomUUID(),
  } as unknown as BuiltinToolRuntimeContext
  return { context, messageId: message.id, runId: run.id }
}

/** A "Started work" card for this work in a conversation of its own, as the card job writes it. */
const cardFor = async (prisma: PrismaClient, s: TicketWorkSeed, work: { id: string; taskId: string }) => {
  const thread = await prisma.thread.create({ data: { channelId: s.channelId, agentId: s.agentId } })
  return prisma.message.create({ data: {
    threadId: thread.id, role: 'assistant', agentId: s.agentId, content: 'Started work',
    metadata: { [TICKET_WORK_STARTED_METADATA_KEY]: { schemaVersion: 1, workId: work.id, taskId: work.taskId } },
  } })
}

const userRows = (prisma: PrismaClient, threadId: string) =>
  prisma.message.findMany({ where: { threadId, role: 'user' }, orderBy: { createdAt: 'asc' } })

const send = (turn: Turn, conversation: string) =>
  runAgentConversationSendTool(turn.context, { conversation, message: 'model words, never used' })

runDatabaseTest('the person\'s own typed message is their steer; the model\'s words never are', async (t) => {
  const prisma = new PrismaClient()
  const s = await seedTicketWork(prisma)
  t.after(async () => { await s.cleanup(); await prisma.$disconnect() })
  const seen = new Set<string>()
  const task = await newTask(prisma, s)
  await move(prisma, s, task.id, s.columns.inProgress)
  await drainTicketJobs(prisma, s, seen)
  const work = await prisma.agentTicketWork.findFirstOrThrow({ where: { triggerId: s.triggerId, taskId: task.id } })
  await finishRuns(prisma, work.threadId)

  // send_message with words the model wrote: refused, nothing written.
  const reworded = await liveTurn(prisma, s, { userId: s.editorId, words: 'jo, pouzij staging url pls' })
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
  await send(reworded, work.threadId)
  assert.equal((await userRows(prisma, work.threadId)).length, 1)

  // send_message with exactly the typed words is the same steer.
  const exact = await liveTurn(prisma, s, { userId: s.editorId, words: 'Use the staging URL.' })
  assert.match((await runSendMessageTool(exact.context, { threadId: work.threadId, content: 'Use the staging URL.' }))
    .outputPreview, /^Passed/)

  await drainTicketJobs(prisma, s, seen)
  const delivery = await prisma.agentTriggerDelivery.findUniqueOrThrow({
    where: { triggerId_dedupeKey: { triggerId: s.triggerId, dedupeKey: `thread:${s.triggerId}:${steer.id}` } },
  })
  assert.equal(delivery.status, 'delivered')
  assert.equal((delivery.payload as { wakeReason?: string }).wakeReason, 'thread_message')
})

runDatabaseTest('a steer is refused for a non-editor, withdrawn rights, restricted words, a non-live run, '
  + 'finished work and another ticket\'s card', async (t) => {
  const prisma = new PrismaClient()
  const s = await seedTicketWork(prisma)
  t.after(async () => { await s.cleanup(); await prisma.$disconnect() })
  const seen = new Set<string>()
  const [login, invoices] = [await newTask(prisma, s, { title: 'Login' }), await newTask(prisma, s, { title: 'Invoices' })]
  for (const task of [login, invoices]) await move(prisma, s, task.id, s.columns.inProgress)
  await drainTicketJobs(prisma, s, seen)
  const loginWork = await prisma.agentTicketWork.findFirstOrThrow({ where: { taskId: login.id } })
  const invoiceWork = await prisma.agentTicketWork.findFirstOrThrow({ where: { taskId: invoices.id } })
  const refusedWith = async (turn: Turn, threadId: string, pattern: RegExp) => {
    const before = (await userRows(prisma, threadId)).length
    assert.match((await send(turn, threadId)).outputPreview, pattern)
    assert.equal((await userRows(prisma, threadId)).length, before, 'nothing written')
  }

  // Somebody who cannot edit the board (the visitor is in no project).
  // Somebody outside the work's project: refused by the workspace's own admission, before any ticket is named.
  const outsider = await send(await liveTurn(prisma, s, { userId: s.outsiderId, words: 'ship it' }), loginWork.threadId)
  assert.match(outsider.outputPreview, /unavailable/)
  assert.doesNotMatch(outsider.outputPreview, new RegExp(login.id))
  // Restricted content of its own.
  await refusedWith(await liveTurn(prisma, s, { userId: s.editorId, words: 'use the Q3 numbers', restricted: true }),
    loginWork.threadId, /restricted content/)
  // A run that is no longer live.
  const stale = await liveTurn(prisma, s, { userId: s.editorId, words: 'yes' })
  await prisma.run.update({ where: { id: stale.runId }, data: { status: 'completed' } })
  await refusedWith(stale, loginWork.threadId, /Only the one message the person just typed/)

  // Under the invoice ticket's card, the login ticket is not this exchange's.
  const invoiceCard = await cardFor(prisma, s, invoiceWork)
  await refusedWith(await liveTurn(prisma, s, { userId: s.editorId, words: 'yes, go ahead',
    card: invoiceCard }), loginWork.threadId, /only that ticket's work/)
  // A reply whose own root disagrees with the run's exchange is not this person's turn.
  const crossed = await liveTurn(prisma, s, { userId: s.editorId, words: 'yes', card: invoiceCard })
  await prisma.run.update({ where: { id: crossed.runId }, data: { replyRootMessageId: null } })
  await refusedWith(crossed, invoiceWork.threadId, /Only the one message the person just typed/)
  // A card deleted after the reply: where it belongs can no longer be told.
  const goneCard = await cardFor(prisma, s, invoiceWork)
  const orphan = await liveTurn(prisma, s, { userId: s.editorId, words: 'yes', card: goneCard })
  await prisma.message.update({ where: { id: goneCard.id }, data: { deletedAt: new Date() } })
  await refusedWith(orphan, invoiceWork.threadId, /answered under is gone/)

  // Rights withdrawn: the editor leaves the project.
  await prisma.projectMember.delete({ where: { projectId_userId: { projectId: s.projectId, userId: s.editorId } } })
  await refusedWith(await liveTurn(prisma, s, { userId: s.editorId, words: 'yes' }), loginWork.threadId,
    /unavailable/)
  await prisma.projectMember.create({ data: { projectId: s.projectId, userId: s.editorId } })

  // Finished work under its card: the ticket comes back with new work in the
  // same thread, and an answer for the old work wakes nothing.
  const loginCard = await cardFor(prisma, s, loginWork)
  await prisma.agentTicketWork.update({ where: { id: loginWork.id }, data: { status: 'done', endedAt: new Date(),
    endedReason: 'left_flow' } })
  await prisma.agentTicketWork.create({ data: { organizationId: s.organizationId, triggerId: s.triggerId,
    agentId: s.agentId, taskId: login.id, projectId: s.projectId, threadId: loginWork.threadId, status: 'active' } })
  await refusedWith(await liveTurn(prisma, s, { userId: s.editorId, words: 'sure', card: loginCard }),
    loginWork.threadId, /has ended/)
  // And a steer naming the ended record, however it was written, is skipped at dispatch.
  const late = await prisma.message.create({ data: { threadId: loginWork.threadId, role: 'user', userId: s.editorId,
    content: 'sure', metadata: { ticketWorkSteer: true, ticketWorkSteerWorkId: loginWork.id } } })
  await enqueueTicketWorkThreadMessage(prisma, { organizationId: s.organizationId, messageId: late.id })
  await drainTicketJobs(prisma, s, seen)
  const delivery = await prisma.agentTriggerDelivery.findUniqueOrThrow({
    where: { triggerId_dedupeKey: { triggerId: s.triggerId, dedupeKey: `thread:${s.triggerId}:${late.id}` } },
  })
  assert.equal(delivery.status, 'skipped')
})

runDatabaseTest('a restarted turn answers with its first steer; a corrected answer or another person\'s resume is refused',
  async (t) => {
    const prisma = new PrismaClient()
    const s = await seedTicketWork(prisma)
    t.after(async () => { await s.cleanup(); await prisma.$disconnect() })
    const seen = new Set<string>()
    const task = await newTask(prisma, s)
    await move(prisma, s, task.id, s.columns.inProgress)
    await drainTicketJobs(prisma, s, seen)
    const work = await prisma.agentTicketWork.findFirstOrThrow({ where: { triggerId: s.triggerId, taskId: task.id } })
    await finishRuns(prisma, work.threadId)
    const card = await cardFor(prisma, s, work)

    const turn = await liveTurn(prisma, s, { userId: s.editorId, words: 'staging, please', card })
    assert.match((await send(turn, work.threadId)).outputPreview, /^Passed/)
    const [steer] = await userRows(prisma, work.threadId)
    assert.ok(steer)

    // The person restarts the turn: a new run of the same message finds the steer it already wrote.
    await prisma.run.update({ where: { id: turn.runId }, data: { status: 'completed' } })
    const restart = await prisma.run.create({ data: { agentId: s.agentId, threadId: card.threadId, status: 'running',
      triggerMessageId: turn.messageId, replyRootMessageId: card.id, restartOfRunId: turn.runId } })
    const restarted = { ...turn, runId: restart.id, context: { ...turn.context,
      run: { ...turn.context.run, id: restart.id, resumedByUserId: s.editorId } } as BuiltinToolRuntimeContext }
    assert.match((await send(restarted, work.threadId)).outputPreview, /^Passed/)
    assert.equal((await userRows(prisma, work.threadId)).length, 1, 'nothing written twice')

    // The same restart pressed by somebody else is not the person's turn.
    const pressedByOther = { ...restarted, context: { ...restarted.context,
      run: { ...restarted.context.run, resumedByUserId: s.outsiderId } } as BuiltinToolRuntimeContext }
    const before = (await userRows(prisma, work.threadId)).length
    assert.match((await send(pressedByOther, work.threadId)).outputPreview, /Only the one message the person just typed/)
    assert.equal((await userRows(prisma, work.threadId)).length, before)

    // A corrected answer: two typed messages drained into one run steer nothing.
    const corrected = await liveTurn(prisma, s, { userId: s.editorId, words: 'no wait, production', card })
    const correction = await prisma.message.create({ data: { threadId: card.threadId, role: 'user', userId: s.editorId,
      content: 'sorry, staging after all', rootMessageId: card.id, metadata: { authorship: PERSON_MESSAGE_AUTHORSHIP } } })
    await prisma.run.update({ where: { id: corrected.runId }, data: { drainedMessageIds: [correction.id] } })
    assert.match((await send(corrected, work.threadId)).outputPreview, /Only the one message the person just typed/)
    assert.equal((await userRows(prisma, work.threadId)).length, before)
  })
