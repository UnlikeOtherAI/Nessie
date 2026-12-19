import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { PrismaClient } from '@prisma/client'
import { enqueueTicketWorkThreadMessage, ensureDefaultThread, ensurePrivateAgentHome } from '@nessie/team-admin'
import { lockTicketWorkCard } from '@nessie/team-admin/ticket-work-conversation'
import { PERSON_MESSAGE_AUTHORSHIP, TICKET_WORK_THREAD_MESSAGE_TOPIC } from '@nessie/schemas'

import { runSendMessageTool } from '../../src/run/pa-tools/message-delivery.js'
import { messageRequest, otherRequest } from '../../src/run/execute/trigger-words.js'
import { runDatabaseTest } from './support.js'
import {
  CHANGED_MEANWHILE, colleagueOf, EDITED, NO_WORDS, NOT_OWN, READ_UNKNOWN, restartOf, send, setUpRun, startedWork,
  typedTurn, userRows, waitForCardLockWaiters, WROTE_AGAIN, type Room, type Turn,
} from './ticket-steer-fixture.js'
import { drainTicketJobs, seedTicketWork } from './ticket-work-fixture.js'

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
// Turns are taken as `ticket-steer-fixture.ts` describes.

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
  // Deleted: the message is no longer theirs to pass on, so the turn is not theirs either; nothing is sent.
  await prisma.message.update({ where: { id: turn.messageId }, data: { deletedAt: new Date() } })
  assert.match((await send(restarted, work.threadId)).outputPreview, NOT_OWN)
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

runDatabaseTest('a message edited before the run read it is passed on, whatever follows it; one whose words changed '
  + 'after it was read, or between the two reads, is refused, nothing written, whatever the clocks say', async (t) => {
  const prisma = new PrismaClient()
  const s = await seedTicketWork(prisma)
  t.after(async () => { await s.cleanup(); await prisma.$disconnect() })
  const seen = new Set<string>()
  const { work, card } = await startedWork(prisma, s, seen, 'Staging deploy')
  const rows = async () => (await userRows(prisma, work.threadId)).length
  // As the API's edit writes it: new words, stamped by the API server's clock.
  const edit = (turn: Turn, content: string, editedAt = new Date()) =>
    prisma.message.update({ where: { id: turn.messageId }, data: { content, editedAt } })

  // Edited, then the job read it and the run set up: the model judged the edited words, so they go.
  const before = await typedTurn(prisma, s, card.room, { words: 'staging, please', rootMessageId: card.id })
  await edit(before, 'production, please')
  await setUpRun(prisma, before, messageRequest('production, please'))
  assert.match((await send(before, work.threadId)).outputPreview, /^Passed/)
  assert.equal((await rows()), 1)
  assert.equal((await userRows(prisma, work.threadId))[0]!.content, 'production, please')

  // Edited while the model was thinking: it judged the words it read, not these, though the edit's
  // stamp reads earlier than any run start (a clock behind, or a takeover that started again).
  const after = await typedTurn(prisma, s, card.room, { words: 'staging, please', rootMessageId: card.id })
  await edit(after, 'production, please', new Date(Date.now() - 3_600_000))
  assert.match((await send(after, work.threadId)).outputPreview, CHANGED_MEANWHILE)
  assert.equal(await rows(), 1, 'nothing written')

  // Edited back to the words the run read: those are the words the model judged, so they go.
  const back = await typedTurn(prisma, s, card.room, { words: 'and the logs', rootMessageId: card.id })
  await edit(back, 'and the metrics')
  await edit(back, 'and the logs')
  assert.match((await send(back, work.threadId)).outputPreview, /^Passed/)
  assert.equal(await rows(), 2)

  // A run that holds no record of the words it read refuses as unknown, not as an edit nobody made.
  const unread = await typedTurn(prisma, s, card.room, { words: 'and the alerts', rootMessageId: card.id })
  unread.context.runContext = { ...unread.context.runContext!, triggerContentDigest: null }
  assert.match((await send(unread, work.threadId)).outputPreview, READ_UNKNOWN)
  assert.equal(await rows(), 2, 'nothing written')

  // Edited after the job read the request but before setup read the conversation: the prompt holds the edited
  // turn and closes with the words the job read, which the model was asked. The message no longer reads so.
  const between = await typedTurn(prisma, s, card.room, { words: 'and the dashboards', rootMessageId: card.id })
  await edit(between, 'and the runbooks')
  const prompt = await setUpRun(prisma, between, messageRequest('and the dashboards'))
  assert.equal(prompt.at(-1)?.content, 'and the dashboards', 'the prompt closes with the request the job read')
  assert.match((await send(between, work.threadId)).outputPreview, CHANGED_MEANWHILE)
  assert.equal(await rows(), 2, 'nothing written')

  // Ticket news lands after the person's answer before the run sets up: the trigger is no longer the window's
  // last turn, but the run was asked its words all the same, so the unchanged answer goes, once.
  const followed = await typedTurn(prisma, s, card.room, { words: 'and the traces', rootMessageId: card.id })
  await prisma.message.create({ data: { threadId: card.room.threadId, role: 'assistant', agentId: card.room.agentId,
    content: 'Deploy started on staging.', rootMessageId: card.id } })
  await setUpRun(prisma, followed, messageRequest('and the traces'))
  assert.match((await send(followed, work.threadId)).outputPreview, /^Passed/)
  assert.match((await send(followed, work.threadId)).outputPreview, /^Passed/)
  assert.equal(await rows(), 3, 'passed on once')

  // Asked in other words (a channel's response policy, the only promptOverride on a person's turn): the request
  // quotes the message as it read when the policy decided, the window holds it as it reads at setup, and which of
  // the two the model judged cannot be told, so the run holds no digest and nothing goes.
  const guided = await typedTurn(prisma, s, card.room, { words: 'and the queues', rootMessageId: card.id })
  await setUpRun(prisma, guided, otherRequest('Follow this room\'s standing guidance for the reply.'))
  assert.match((await send(guided, work.threadId)).outputPreview, READ_UNKNOWN)
  assert.equal(await rows(), 3, 'nothing written')
  // Even when the quote and the window read the same.
  const unseen = await typedTurn(prisma, s, card.room, { words: 'and the caches', rootMessageId: card.id })
  await setUpRun(prisma, unseen, otherRequest('Answer briefly.\n\nOriginal human message:\nand the caches'))
  assert.match((await send(unseen, work.threadId)).outputPreview, READ_UNKNOWN)
  assert.equal(await rows(), 3, 'nothing written')
  // Edited after the policy decided: the request quotes the old words while the message and the window turn
  // read the new ones, which the model was never asked to pass on.
  const quoted = await typedTurn(prisma, s, card.room, { words: 'and the backups', rootMessageId: card.id })
  await edit(quoted, 'and the snapshots')
  await setUpRun(prisma, quoted, otherRequest('Answer briefly.\n\nOriginal human message:\nand the backups'))
  assert.match((await send(quoted, work.threadId)).outputPreview, READ_UNKNOWN)
  assert.equal(await rows(), 3, 'nothing written')
})

runDatabaseTest('a reply that is only an attachment has no words to pass on: refused, nothing written or dispatched, '
  + 'whatever follows it', async (t) => {
  const prisma = new PrismaClient()
  const s = await seedTicketWork(prisma)
  t.after(async () => { await s.cleanup(); await prisma.$disconnect() })
  const seen = new Set<string>()
  const { work, card } = await startedWork(prisma, s, seen, 'Staging deploy')
  const dispatches = () => prisma.queueJob.count({ where: { topic: TICKET_WORK_THREAD_MESSAGE_TOPIC,
    payload: { path: ['organizationId'], equals: s.organizationId } } })
  const before = await dispatches()
  // As the API stores a message sent with a file and no words: empty content, the file pointing at it.
  const fileOnly = async () => {
    const turn = await typedTurn(prisma, s, card.room, { words: '', rootMessageId: card.id })
    await prisma.attachment.create({ data: { organizationId: s.organizationId, uploaderId: s.editorId,
      messageId: turn.messageId, kind: 'file', mime: 'application/pdf', filename: 'staging.pdf', sizeBytes: 1024n,
      storageKey: `test/${randomUUID()}` } })
    return turn
  }

  // Ticket news lands after it before the run sets up.
  const followed = await fileOnly()
  await prisma.message.create({ data: { threadId: card.room.threadId, role: 'assistant', agentId: card.room.agentId,
    content: 'Deploy started on staging.', rootMessageId: card.id } })
  await setUpRun(prisma, followed, messageRequest(''))
  assert.match((await send(followed, work.threadId)).outputPreview, NO_WORDS)

  // The window's last turn.
  const last = await fileOnly()
  await setUpRun(prisma, last, messageRequest(''))
  assert.match((await send(last, work.threadId)).outputPreview, NO_WORDS)

  assert.equal((await userRows(prisma, work.threadId)).length, 0, 'no steer written')
  assert.equal(await dispatches(), before, 'no dispatch queued')
})

runDatabaseTest('a card deleted while a steer under it is being written: the steer waits for the card\'s lock '
  + 'and is refused, nothing written', async (t) => {
  const prisma = new PrismaClient()
  const s = await seedTicketWork(prisma)
  t.after(async () => { await s.cleanup(); await prisma.$disconnect() })
  const seen = new Set<string>()
  const { work, card } = await startedWork(prisma, s, seen, 'Staging deploy')
  const turn = await typedTurn(prisma, s, card.room, { words: 'staging, please', rootMessageId: card.id })

  // The person deletes the card as its deletion does (`softDeleteMessage`): under the card's lock, before any row.
  let release!: () => void
  const held = new Promise<void>((resolve) => { release = resolve })
  let taken!: () => void
  const lockTaken = new Promise<void>((resolve) => { taken = resolve })
  const deleting = prisma.$transaction(async (tx) => {
    await lockTicketWorkCard(tx, work.id)
    taken()
    await held
    await tx.message.update({ where: { id: card.id }, data: { deletedAt: new Date(), content: '' } })
  }, { timeout: 20_000 })
  await lockTaken
  const steering = send(turn, work.threadId)
  try {
    // The contention itself: the steer is queued on the card's lock.
    await waitForCardLockWaiters(prisma, work.id)
    assert.equal((await userRows(prisma, work.threadId)).length, 0, 'the steer waits for the card\'s lock')
  } finally {
    release()
    await deleting
  }
  assert.match((await steering).outputPreview, /answered under is gone/)
  assert.equal((await userRows(prisma, work.threadId)).length, 0, 'nothing written under a deleted card')
})
