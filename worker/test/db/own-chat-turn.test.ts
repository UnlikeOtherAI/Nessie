import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { admitConversationMessage } from '@nessie/db'
import { PERSON_MESSAGE_AUTHORSHIP, TICKET_WORK_THREAD_MESSAGE_TOPIC } from '@nessie/schemas'
import { PrismaClient, type Prisma } from '@prisma/client'

import { runAgentConversationMoveTool } from '../../src/run/pa-tools/agent-conversation-move.js'
import { personsOwnChatTurn } from '../../src/run/pa-tools/own-chat-turn.js'
import { runDatabaseTest } from './support.js'
import {
  colleagueOf, continueOf, moveUpdates, NOT_OWN, personMessage, restartOf, send, startedWork, steerInto, typedTurn,
  userRows, WROTE_AGAIN, type Turn,
} from './ticket-steer-fixture.js'
import { seedTicketWork, type TicketWorkSeed } from './ticket-work-fixture.js'

// The one rule for the person's own chat turn (`personsOwnChatTurn`), which
// the ticket steer and `agent_conversation_move` both read
// (docs/plans/2026-12-17-agent-conversation-organisation.md → D2 "Answering",
// D3): every message of the turn — its own, its batch, drained and steered
// ones — is the person's own message, one a connected app sent for them
// included. The steer adds its one-message count and its one anchor on top.

const NOT_LIVE = /Only the person this chat is with can move its updates/

const verdict = async (turn: Turn) => (await personsOwnChatTurn(turn.context, turn.userId)).kind

/** A seeded ticket board; `users` collects people a case adds, removed after the seed's own cleanup. */
const withSeed = (name: string, body: (prisma: PrismaClient, s: TicketWorkSeed, users: string[]) => Promise<void>) =>
  runDatabaseTest(name, async (t) => {
    const prisma = new PrismaClient()
    const s = await seedTicketWork(prisma)
    const users: string[] = []
    t.after(async () => {
      await s.cleanup()
      await prisma.user.deleteMany({ where: { id: { in: users } } })
      await prisma.$disconnect()
    })
    await body(prisma, s, users)
  })

withSeed('a message a connected app sent for the person is their own turn, for the steer and the move alike: as the '
  + 'turn\'s own message, drained into it or steered into it, exactly as when they type it', async (prisma, s) => {
  const { work, card } = await startedWork(prisma, s, new Set(), 'Staging deploy')
  const dm = card.room
  const binding = await prisma.agentConversationBinding.findFirstOrThrow({ where: { threadId: dm.threadId } })
  const message = (words: string) => personMessage(prisma, dm, s.editorId, words, { rootMessageId: card.id })

  for (const agentCredentialId of [randomUUID(), undefined]) {
    const who = agentCredentialId ? 'app' : 'person'
    const turn = () => typedTurn(prisma, s, dm, { words: 'staging', rootMessageId: card.id, agentCredentialId })
    const posted = await turn()
    const drained = await turn()
    await prisma.run.update({ where: { id: drained.runId },
      data: { drainedMessageIds: [(await message('production')).id] } })
    const steered = await turn()
    await steerInto(prisma, steered.runId, (await message('production')).id)
    for (const [name, own] of [['posted', posted], ['drained', drained], ['steered', steered]] as const) {
      assert.equal(await verdict(own), 'own', `${who}: ${name}`)
    }
    const before = (await userRows(prisma, work.threadId)).length
    assert.match((await send(posted, work.threadId)).outputPreview, /^Passed/, who)
    // Two messages: which one answers the ticket cannot be told, whoever sent them.
    assert.match((await send(drained, work.threadId)).outputPreview, WROTE_AGAIN, who)
    assert.match((await send(steered, work.threadId)).outputPreview, WROTE_AGAIN, who)
    assert.equal((await userRows(prisma, work.threadId)).length, before + 1, who)

    const sources = [binding.id]
    const reportsTo = async () => (await prisma.agentConversationBinding.findUniqueOrThrow({
      where: { id: binding.id } })).threadId
    const from = await reportsTo()
    assert.match((await moveUpdates(prisma, posted, { to: 'new', sources })).outputPreview,
      /^Moved to a new conversation/, who)
    assert.notEqual(await reportsTo(), from, who)
    assert.match((await moveUpdates(prisma, drained, { to: dm.threadId, sources })).outputPreview,
      /^Moved to that conversation/, who)
    assert.equal(await reportsTo(), dm.threadId, who)
    assert.match((await moveUpdates(prisma, steered, { to: 'new', sources })).outputPreview,
      /^Moved to a new conversation/, who)
    assert.notEqual(await reportsTo(), dm.threadId, who)
  }
})

withSeed('a steer and a move are each audited once as the person\'s, naming the credential of the connected app whose '
  + 'message asked when one did; a repeat of either is not audited again', async (prisma, s) => {
  const { work, card } = await startedWork(prisma, s, new Set(), 'Staging deploy')
  const binding = await prisma.agentConversationBinding.findFirstOrThrow({ where: { threadId: card.room.threadId } })
  const audits = (action: string) => prisma.auditLog.findMany({ where: { organizationId: s.organizationId, action },
    orderBy: { createdAt: 'asc' }, select: { actorType: true, actorId: true, resourceType: true, resourceId: true,
      outcome: true, metadata: true } })

  for (const [index, agentCredentialId] of [undefined, randomUUID()].entries()) {
    const via = agentCredentialId ? { agentCredentialId, via: 'mcp_agent_credential' } : { via: 'agent_tool' }
    const turn = await typedTurn(prisma, s, card.room, { words: 'staging', rootMessageId: card.id, agentCredentialId })
    assert.match((await send(turn, work.threadId)).outputPreview, /^Passed/)
    assert.match((await send(turn, work.threadId)).outputPreview, /^Passed/)
    const steer = (await userRows(prisma, work.threadId)).at(-1)!
    const steers = await audits('ticket.work_steered')
    assert.equal(steers.length, index + 1, 'one row per steer written, none for its repeat')
    assert.deepEqual(steers[index], { actorType: 'user', actorId: s.editorId, resourceType: 'thread',
      resourceId: work.threadId, outcome: 'success', metadata: { agentId: card.room.agentId, workId: work.id,
        taskId: work.taskId, messageId: steer.id, fromMessageId: turn.messageId, ...via } })

    const move = () => moveUpdates(prisma, turn, { to: 'new', sources: [binding.id] })
    assert.match((await move()).outputPreview, /^Moved to a new conversation/)
    assert.match((await move()).outputPreview, /^This move was already made/)
    const moves = await audits('conversation.updates_moved')
    assert.equal(moves.length, index + 1, 'one row per move made, none for its repeat')
    const { agentCredentialId: named, via: door } = moves[index]!.metadata as Record<string, unknown>
    assert.deepEqual([moves[index]!.actorType, moves[index]!.actorId], ['user', s.editorId])
    assert.deepEqual({ ...(named ? { agentCredentialId: named } : {}), via: door }, via)
  }
})

withSeed('a Restart the person pressed keeps the connected app\'s name in the steer\'s and the move\'s audit rows, '
  + 'and the message\'s receipt is the same one with or without it', async (prisma, s) => {
  const { work, card } = await startedWork(prisma, s, new Set(), 'Staging deploy')
  const dm = card.room
  const binding = await prisma.agentConversationBinding.findFirstOrThrow({ where: { threadId: dm.threadId } })
  const agentCredentialId = randomUUID()
  const asked = await typedTurn(prisma, s, dm, { words: 'staging', rootMessageId: card.id, agentCredentialId })
  const receipt = (await prisma.run.findUniqueOrThrow({ where: { id: asked.runId } })).triggerDeliveryId
  const unnamed = { ...asked.actorContext,
    actionContext: { ...asked.actorContext.actionContext, agentCredentialId: undefined } }
  const again = await prisma.$transaction((tx) => admitConversationMessage(tx, unnamed,
    { agentId: dm.agentId, channelId: dm.channelId, threadId: dm.threadId, messageId: asked.messageId }))
  assert.deepEqual([again.triggerDeliveryId, again.replay], [receipt, true])

  const restarted = await restartOf(prisma, s, asked, s.editorId)
  assert.equal(restarted.context.actorContext.actionContext.agentCredentialId, undefined, 'the presser\'s own context')
  assert.match((await send(restarted, work.threadId)).outputPreview, /^Passed/)
  // The move tool loads the run's own task.
  await prisma.task.create({ data: { agentId: dm.agentId, organizationId: s.organizationId, runId: restarted.runId,
    title: 'restarted' } })
  assert.match((await moveUpdates(prisma, restarted, { to: 'new', sources: [binding.id] })).outputPreview,
    /^Moved to a new conversation/)
  for (const action of ['ticket.work_steered', 'conversation.updates_moved']) {
    const rows = await prisma.auditLog.findMany({ where: { organizationId: s.organizationId, action } })
    assert.equal(rows.length, 1, action)
    const { agentCredentialId: named, via } = rows[0]!.metadata as Record<string, unknown>
    assert.deepEqual([named, via], [agentCredentialId, 'mcp_agent_credential'], action)
  }
})

withSeed('a connected app\'s message steered into the person\'s own turn is named in the move\'s audit row, the latest '
  + 'one first and through a Restart, and decides nothing else', async (prisma, s) => {
  const { card } = await startedWork(prisma, s, new Set(), 'Staging deploy')
  const dm = card.room
  const binding = await prisma.agentConversationBinding.findFirstOrThrow({ where: { threadId: dm.threadId } })
  /**
   * A message (a connected app's, or one the person typed) steered into `turn`
   * with its own receipt, as `claimSteeringMessages` records it. The receipt is
   * chat ingress's, so it comes from a turn of its own, which takes no part.
   * `sentAt` is when the message was sent, where the order matters.
   */
  const steerWithReceipt = async (turn: Turn, agentCredentialId: string | undefined, sentAt?: Date) => {
    const sent = await typedTurn(prisma, s, dm, { words: 'and move its updates out', rootMessageId: card.id,
      agentCredentialId })
    if (sentAt) await prisma.message.update({ where: { id: sent.messageId }, data: { createdAt: sentAt } })
    const { triggerDeliveryId } = await prisma.run.findUniqueOrThrow({ where: { id: sent.runId } })
    await prisma.run.update({ where: { id: turn.runId },
      data: { drainedTriggerDeliveryIds: { push: triggerDeliveryId! } } })
    await steerInto(prisma, turn.runId, sent.messageId)
    return triggerDeliveryId!
  }
  const named = async (turn: Turn) => {
    assert.equal(await verdict(turn), 'own')
    assert.match((await moveUpdates(prisma, turn, { to: 'new', sources: [binding.id] })).outputPreview,
      /^Moved to a new conversation/)
    const row = await prisma.auditLog.findFirstOrThrow({ where: { organizationId: s.organizationId,
      action: 'conversation.updates_moved' }, orderBy: { createdAt: 'desc' } })
    const { agentCredentialId, via } = row.metadata as Record<string, unknown>
    return [agentCredentialId, via]
  }
  const typed = (agentCredentialId?: string) =>
    typedTurn(prisma, s, dm, { words: 'staging', rootMessageId: card.id, agentCredentialId })
  const [root, first, latest] = [randomUUID(), randomUUID(), randomUUID()]

  const own = await typed()
  await steerWithReceipt(own, first)
  assert.deepEqual(await named(own), [first, 'mcp_agent_credential'], 'the person typed the turn; the app asked')

  const appTurn = await typed(root)
  await steerWithReceipt(appTurn, undefined)
  assert.deepEqual(await named(appTurn), [root, 'mcp_agent_credential'], 'a message the person typed names no app')
  const both = await typed(root)
  const now = Date.now()
  const receipts = [await steerWithReceipt(both, first, new Date(now - 2_000)),
    await steerWithReceipt(both, latest, new Date(now - 1_000))]
  await steerWithReceipt(both, undefined)
  // The receipts were written, and drained, the other way round: the message sent last still names its app.
  for (const [index, id] of receipts.entries()) {
    await prisma.agentTriggerDelivery.update({ where: { id },
      data: { createdAt: new Date(Date.now() + 60_000 * (receipts.length - index)) } })
  }
  const { drainedTriggerDeliveryIds } = await prisma.run.findUniqueOrThrow({ where: { id: both.runId } })
  await prisma.run.update({ where: { id: both.runId },
    data: { drainedTriggerDeliveryIds: { set: [...drainedTriggerDeliveryIds].reverse() } } })
  const restarted = await restartOf(prisma, s, both, s.editorId)
  await prisma.task.create({ data: { agentId: dm.agentId, organizationId: s.organizationId, runId: restarted.runId,
    title: 'restarted' } })
  assert.deepEqual(await named(restarted), [latest, 'mcp_agent_credential'])
})

withSeed('a request sent from Clients in the person\'s name is not their chat turn, as the turn\'s own message or '
  + 'drained into it, whatever the marker holds', async (prisma, s) => {
  const { work, card } = await startedWork(prisma, s, new Set(), 'Staging deploy')
  const dm = card.room
  const markRequest = (id: string, clientsEmailRequest: unknown) => prisma.message.update({ where: { id },
    data: { metadata: { authorship: PERSON_MESSAGE_AUTHORSHIP, clientsEmailRequest } as Prisma.InputJsonObject } })
  for (const agentCredentialId of [randomUUID(), undefined]) {
    for (const request of [{ selectionKind: 'all' }, 'unreadable']) {
      const turn = () => typedTurn(prisma, s, dm, { words: 'staging', rootMessageId: card.id, agentCredentialId })
      const posted = await turn()
      await markRequest(posted.messageId, request)
      const drained = await turn()
      const folded = await personMessage(prisma, dm, s.editorId, 'production', { rootMessageId: card.id })
      await markRequest(folded.id, request)
      await prisma.run.update({ where: { id: drained.runId }, data: { drainedMessageIds: [folded.id] } })
      for (const refused of [posted, drained]) {
        assert.match((await send(refused, work.threadId)).outputPreview, NOT_OWN)
        await assert.rejects(runAgentConversationMoveTool(refused.context, { to: 'new' }), NOT_LIVE)
      }
    }
  }
  assert.equal((await userRows(prisma, work.threadId)).length, 0, 'nothing written')
})

withSeed('a message that shares an email is never passed on to a ticket, whether the person or a connected app sent '
  + 'it and whatever the marker holds', async (prisma, s) => {
  const { work, card } = await startedWork(prisma, s, new Set(), 'Staging deploy')
  const jobs = () => prisma.queueJob.count({ where: { topic: TICKET_WORK_THREAD_MESSAGE_TOPIC,
    payload: { path: ['organizationId'], equals: s.organizationId } } })
  const before = await jobs()
  const doorway = { source: 'gmail', accountId: randomUUID(), mode: 'thread', threadId: 'thread-1' }
  for (const agentCredentialId of [undefined, randomUUID()]) {
    // As a shared email stores it, and one no reader could parse.
    for (const mailSurfaceDoorway of [doorway, 'unreadable']) {
      const turn = await typedTurn(prisma, s, card.room, { words: 'See this: the invoice is overdue',
        rootMessageId: card.id, agentCredentialId })
      await prisma.message.update({ where: { id: turn.messageId },
        data: { metadata: { authorship: PERSON_MESSAGE_AUTHORSHIP, mailSurfaceDoorway } } })
      assert.match((await send(turn, work.threadId)).outputPreview, /restricted content/)
    }
  }
  assert.equal((await userRows(prisma, work.threadId)).length, 0, 'nothing written')
  assert.equal(await jobs(), before, 'nothing dispatched')
})

withSeed('a two-message batch is the person\'s turn, written twice, not somebody else\'s', async (prisma, s) => {
  const { work, card } = await startedWork(prisma, s, new Set(), 'Staging deploy')
  const first = await personMessage(prisma, card.room, s.editorId, 'staging', { rootMessageId: card.id })
  const batched = await typedTurn(prisma, s, card.room, { words: 'no, production', rootMessageId: card.id,
    batchMessageIds: [first.id] })
  assert.equal(await verdict(batched), 'own')
  assert.match((await send(batched, work.threadId)).outputPreview, WROTE_AGAIN)
  assert.equal((await userRows(prisma, work.threadId)).length, 0)
})

withSeed('a first Restart or Continue the person pressed passes their message on; one nobody or somebody else '
  + 'pressed does not', async (prisma, s, users) => {
  const colleague = await colleagueOf(prisma, s)
  users.push(colleague)
  const { work, card } = await startedWork(prisma, s, new Set(), 'Staging deploy')
  const rows = async () => (await userRows(prisma, work.threadId)).length

  // Restart before anything was sent: no receipt yet, so the steer is written now.
  const restarted = await restartOf(prisma, s,
    await typedTurn(prisma, s, card.room, { words: 'staging, please', rootMessageId: card.id }), s.editorId)
  assert.match((await send(restarted, work.threadId)).outputPreview, /^Passed/)
  assert.equal(await rows(), 1)
  // Continue before anything was sent.
  const continued = await continueOf(prisma,
    await typedTurn(prisma, s, card.room, { words: 'and the logs', rootMessageId: card.id }), s, s.editorId)
  assert.equal(await verdict(continued), 'own')
  assert.match((await send(continued, work.threadId)).outputPreview, /^Passed/)
  assert.equal(await rows(), 2)

  // A Continue somebody else pressed is not the person's turn.
  const theirs = await continueOf(prisma,
    await typedTurn(prisma, s, card.room, { words: 'and the metrics', rootMessageId: card.id }), s, colleague)
  assert.match((await send(theirs, work.threadId)).outputPreview, NOT_OWN)
  await assert.rejects(runAgentConversationMoveTool(theirs.context, { to: 'new' }), NOT_LIVE)
  assert.equal(await rows(), 2)
})

withSeed('the steer reads the anchor the run resolved, which a stored one must not contradict', async (prisma, s) => {
  const seen = new Set<string>()
  const login = await startedWork(prisma, s, seen, 'Login')
  const invoices = await startedWork(prisma, s, seen, 'Invoices')
  const dm = login.card.room
  // Jev placed a top-level message under the invoice card, and storing that anchor failed: the run still
  // answers under the invoice card, so the login ticket's work cannot take it.
  const lost = await typedTurn(prisma, s, dm, { words: 'yes, go ahead', earlierThreadRoot: invoices.card.id })
  await prisma.run.update({ where: { id: lost.runId }, data: { replyRootMessageId: null } })
  assert.match((await send(lost, login.work.threadId)).outputPreview, /only that ticket's work/)
  assert.match((await send(lost, invoices.work.threadId)).outputPreview, /^Passed/)
  // A stored anchor that names another exchange than the run's: which one it answers cannot be told.
  const crossed = await typedTurn(prisma, s, dm, { words: 'yes', earlierThreadRoot: invoices.card.id })
  await prisma.run.update({ where: { id: crossed.runId }, data: { replyRootMessageId: login.card.id } })
  assert.match((await send(crossed, invoices.work.threadId)).outputPreview, /not in the exchange this turn answers/)
})

withSeed('a steer somebody else already wrote for this message is never answered as this person\'s',
  async (prisma, s, users) => {
    const colleague = await colleagueOf(prisma, s)
    users.push(colleague)
    const { work, card } = await startedWork(prisma, s, new Set(), 'Staging deploy')
    const turn = await typedTurn(prisma, s, card.room, { words: 'staging', rootMessageId: card.id })
    // The receipt a concurrent writer left, under this message's key, by another author.
    await prisma.message.create({ data: { threadId: work.threadId, role: 'user', userId: colleague,
      content: 'staging', clientMessageId: `ticket-steer:${turn.messageId}:${work.threadId}`,
      metadata: { ticketWorkSteer: true, ticketWorkSteerWorkId: work.id } } })
    assert.match((await send(turn, work.threadId)).outputPreview, NOT_OWN)
    assert.equal((await userRows(prisma, work.threadId)).length, 1)
  })
