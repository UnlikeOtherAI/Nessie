import assert from 'node:assert/strict'

import { PrismaClient } from '@prisma/client'

import { runAgentConversationMoveTool } from '../../src/run/pa-tools/agent-conversation-move.js'
import { personsOwnChatTurn } from '../../src/run/pa-tools/own-chat-turn.js'
import { runDatabaseTest } from './support.js'
import {
  colleagueOf, continueOf, NOT_OWN, personMessage, restartOf, send, startedWork, steerInto, typedTurn, userRows,
  WROTE_AGAIN, type Turn,
} from './ticket-steer-fixture.js'
import { seedTicketWork, type TicketWorkSeed } from './ticket-work-fixture.js'

// The one rule for the person's own chat turn (`personsOwnChatTurn`), which
// the ticket steer and `agent_conversation_move` both read
// (docs/plans/2026-12-17-agent-conversation-organisation.md → D2 "Answering",
// D3): every message of the turn — its own, its batch, drained and steered
// ones — is the person's own composer message, and none was posted by a
// program connected over MCP under their name. The steer adds its
// one-message count and its one anchor on top.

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

withSeed('a message a connected program posted in the person\'s name is never their own turn, for the steer and '
  + 'the move alike: as the turn\'s own message, drained into it or steered into it', async (prisma, s) => {
  const { work, card } = await startedWork(prisma, s, new Set(), 'Staging deploy')
  const dm = card.room
  const program = (words: string) => personMessage(prisma, dm, s.editorId, words, { byProgram: true })

  const posted = await typedTurn(prisma, s, dm, { words: 'staging', rootMessageId: card.id, byProgram: true })
  const drained = await typedTurn(prisma, s, dm, { words: 'staging', rootMessageId: card.id })
  await prisma.run.update({ where: { id: drained.runId },
    data: { drainedMessageIds: [(await program('production')).id] } })
  const steered = await typedTurn(prisma, s, dm, { words: 'staging', rootMessageId: card.id })
  await steerInto(prisma, steered.runId, (await program('production')).id)

  for (const [name, turn] of [['posted', posted], ['drained', drained], ['steered', steered]] as const) {
    assert.equal(await verdict(turn), 'not_own', name)
    assert.match((await send(turn, work.threadId)).outputPreview, NOT_OWN, name)
    await assert.rejects(runAgentConversationMoveTool(turn.context, { to: 'new' }), NOT_LIVE, name)
  }
  assert.equal((await userRows(prisma, work.threadId)).length, 0)

  // The control: the same shapes typed by the person are their turn; the steer then counts two messages.
  const typedDrain = await typedTurn(prisma, s, dm, { words: 'staging', rootMessageId: card.id })
  const second = await personMessage(prisma, dm, s.editorId, 'production', { rootMessageId: card.id })
  await prisma.run.update({ where: { id: typedDrain.runId }, data: { drainedMessageIds: [second.id] } })
  const typedSteer = await typedTurn(prisma, s, dm, { words: 'staging', rootMessageId: card.id })
  await steerInto(prisma, typedSteer.runId,
    (await personMessage(prisma, dm, s.editorId, 'production', { rootMessageId: card.id })).id)
  for (const turn of [typedDrain, typedSteer]) {
    assert.equal(await verdict(turn), 'own')
    assert.match((await send(turn, work.threadId)).outputPreview, WROTE_AGAIN)
  }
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
