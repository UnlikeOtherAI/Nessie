import assert from 'node:assert/strict'
import test from 'node:test'

import { WITHHELD_MESSAGE_PLACEHOLDER } from '@nessie/runtime'
import type { PrismaClient } from '@prisma/client'
import { fakeWindowPrisma, mainChatTurns, windowTurn } from './conversation-window.fixture.js'
import { createConsumedSourceSink } from './disclosure-basis.js'
import { loadConversation } from './prompt.js'
import { threadLabelOf, threadTokenOf } from './thread-token.js'
import { ticketWorkConversationWhere } from './ticket-work-setup.js'

// Every turn of a run's transcript names the thread it belongs to by a token
// of its root message's id (docs/standards/reply-threads.md → "Reply threads
// (#233)"): `[#a3f9c1 Mon 2026-10-12 09:00 UTC]` on a top-level message,
// `[in #a3f9c1 Mon 2026-10-12 09:00 UTC]` on a reply, each with when that message
// was written on the run's clock (UTC when the run keeps no other zone).

const ROOT_ID = 'a3f9c1d2-0000-4000-8000-000000000001'
const OTHER_ID = 'b7e2d4f6-0000-4000-8000-000000000002'
const REPLY_ID = 'c0ffee11-0000-4000-8000-000000000003'
const AGENT_ID = 'd00dfeed-0000-4000-8000-000000000004'

const load = (prisma: PrismaClient, input: { exchangeRootMessageId?: string; ticketWorkAgentId?: string } = {}) =>
  loadConversation(prisma, {
    consumedSources: createConsumedSourceSink(),
    organizationId: 'organization',
    threadId: 'thread',
    viewer: { kind: 'autonomous' },
    ...input,
  }).then((window) => window.turns)

test('a top-level turn carries its own token and a reply carries its root\'s', async () => {
  const { prisma } = fakeWindowPrisma([
    windowTurn({ at: 0, content: 'Here are the receipts.', id: ROOT_ID }),
    windowTurn({ agentId: AGENT_ID, at: 1, content: 'Which month?', id: REPLY_ID, rootMessageId: ROOT_ID }),
    windowTurn({ at: 2, content: 'Unrelated question.', id: OTHER_ID }),
  ])
  const window = await load(prisma)
  assert.deepEqual(window.map((turn) => turn.threadLabel),
    ['[#a3f9c1 Mon 2026-10-12 09:00 UTC]', '[in #a3f9c1 Mon 2026-10-12 09:00 UTC]',
      '[#b7e2d4 Mon 2026-10-12 09:00 UTC]'])
  // Beside the text, never in it: the raw content is what the person wrote.
  assert.deepEqual(window.map((turn) => turn.content), ['Here are the receipts.', 'Which month?', 'Unrelated question.'])
})

test('a withheld turn keeps its placeholder and no label; a visible reply under it still names its thread', async () => {
  const { prisma } = fakeWindowPrisma([
    windowTurn({
      at: 0, basisScopes: [{ scopeId: 'private-room', scopeType: 'channel' }], content: 'The salary table.', id: ROOT_ID,
    }),
    windowTurn({ at: 1, content: 'Thanks, got it.', id: REPLY_ID, rootMessageId: ROOT_ID }),
  ])
  const [withheld, reply] = await load(prisma)
  assert.equal(withheld?.content, WITHHELD_MESSAGE_PLACEHOLDER)
  assert.equal(withheld?.threadLabel, undefined)
  assert.equal(withheld?.id, undefined)
  // The token names a thread the reply already proves exists, and nothing of
  // what its root said.
  assert.equal(reply?.threadLabel, '[in #a3f9c1 Mon 2026-10-12 09:00 UTC]')
  assert.equal(reply?.content, 'Thanks, got it.')
})

test('a reply whose root left the window still names that root', async () => {
  const turns = [
    windowTurn({ at: 0, content: 'Here are the receipts.', id: ROOT_ID }),
    ...mainChatTurns(44, 1),
    windowTurn({ at: 45, content: 'Sorted.', id: REPLY_ID, rootMessageId: ROOT_ID }),
  ]
  const window = await load(fakeWindowPrisma(turns).prisma)
  assert.ok(!window.some((turn) => turn.id === ROOT_ID), 'the root has scrolled out of the room window')
  assert.equal(window.at(-1)?.threadLabel, '[in #a3f9c1 Mon 2026-10-12 09:00 UTC]')
})

test('the ticket-work conjunct narrows both windows', async () => {
  const { counted, prisma, read } = fakeWindowPrisma([windowTurn({ at: 0, content: 'Steer.', id: ROOT_ID })])
  await load(prisma, { exchangeRootMessageId: ROOT_ID, ticketWorkAgentId: AGENT_ID })
  assert.equal(read.length, 2)
  for (const where of [...counted, ...read.map((window) => window.where)]) {
    assert.deepEqual(where.AND, [ticketWorkConversationWhere(AGENT_ID)])
  }
  assert.equal(read.filter((window) => window.where.OR !== undefined).length, 1, 'one of them is the exchange')
})

test('a label is a pure function of the message ids and creation time, whatever window holds it', async () => {
  assert.equal(threadTokenOf(ROOT_ID), '#a3f9c1')
  assert.equal(threadLabelOf({ id: ROOT_ID, rootMessageId: null }), '[#a3f9c1]')
  assert.equal(threadLabelOf({ id: REPLY_ID, rootMessageId: ROOT_ID }), '[in #a3f9c1]')
  assert.equal(
    threadLabelOf({ id: REPLY_ID, rootMessageId: ROOT_ID }),
    threadLabelOf({ id: OTHER_ID, rootMessageId: ROOT_ID }),
    'every reply under one root names the same thread',
  )

  // The same reply, read by a top-level run, by a run in its thread, and by a
  // later run after the room has grown past a window advance.
  const reply = windowTurn({ at: 30, content: 'Sorted.', id: REPLY_ID, rootMessageId: ROOT_ID })
  const root = windowTurn({ at: 0, content: 'Here are the receipts.', id: ROOT_ID })
  const early = [root, ...mainChatTurns(29, 1), reply]
  const later = [...early, ...mainChatTurns(25, 31, 'later')]
  const labelOfReply = async (turns: typeof early, exchangeRootMessageId?: string) =>
    (await load(fakeWindowPrisma(turns).prisma, exchangeRootMessageId ? { exchangeRootMessageId } : {}))
      .find((turn) => turn.id === REPLY_ID)?.threadLabel
  assert.equal(await labelOfReply(early), '[in #a3f9c1 Mon 2026-10-12 09:00 UTC]')
  assert.equal(await labelOfReply(early, ROOT_ID), '[in #a3f9c1 Mon 2026-10-12 09:00 UTC]')
  assert.equal(await labelOfReply(later), '[in #a3f9c1 Mon 2026-10-12 09:00 UTC]')
})

test('the label carries when the message was written on the run clock, never the clock itself', (t) => {
  const written = new Date('2026-10-25T23:30:00.000Z')
  assert.equal(threadLabelOf({ id: ROOT_ID, rootMessageId: null, createdAt: written }),
    '[#a3f9c1 Sun 2026-10-25 23:30 UTC]')
  assert.equal(threadLabelOf({ id: REPLY_ID, rootMessageId: ROOT_ID, createdAt: written }),
    '[in #a3f9c1 Sun 2026-10-25 23:30 UTC]')
  // In the run's zone: 23:30 UTC on a Sunday is half past midnight on Monday in Prague (CET, the clocks went back).
  assert.equal(threadLabelOf({ id: ROOT_ID, createdAt: written }, 'Europe/Prague'),
    '[#a3f9c1 Mon 2026-10-26 00:30 CET]')
  assert.equal(threadLabelOf({ id: ROOT_ID, createdAt: written }, 'America/New_York'),
    '[#a3f9c1 Sun 2026-10-25 19:30 EDT]')
  // A wall time is two instants across a clock change; the zone says which.
  const summerTime = new Date('2026-10-25T00:30:00.000Z')
  const winterTime = new Date('2026-10-25T01:30:00.000Z')
  assert.equal(threadLabelOf({ id: ROOT_ID, createdAt: summerTime }, 'Europe/Prague'),
    '[#a3f9c1 Sun 2026-10-25 02:30 CEST]')
  assert.equal(threadLabelOf({ id: ROOT_ID, createdAt: winterTime }, 'Europe/Prague'),
    '[#a3f9c1 Sun 2026-10-25 02:30 CET]')
  // The same message reads the same however much later a run renders it.
  const before = threadLabelOf({ id: REPLY_ID, rootMessageId: ROOT_ID, createdAt: written }, 'Europe/Prague')
  t.mock.timers.enable({ apis: ['Date'], now: Date.UTC(2027, 0, 1) })
  assert.equal(threadLabelOf({ id: REPLY_ID, rootMessageId: ROOT_ID, createdAt: written }, 'Europe/Prague'), before)
  t.mock.timers.reset()
})

test('a window is stamped in the zone its run keeps', async () => {
  const { prisma } = fakeWindowPrisma([windowTurn({ at: 0, content: 'Here are the receipts.', id: ROOT_ID })])
  const window = await loadConversation(prisma, {
    consumedSources: createConsumedSourceSink(), organizationId: 'organization', threadId: 'thread',
    timeZone: 'Europe/Prague', viewer: { kind: 'autonomous' },
  })
  assert.equal(window.turns[0]?.threadLabel, '[#a3f9c1 Mon 2026-10-12 11:00 CEST]')
})

test('a message without a usable creation date keeps the undated label', () => {
  assert.equal(threadLabelOf({ id: ROOT_ID, rootMessageId: null }), '[#a3f9c1]')
  assert.equal(threadLabelOf({ id: REPLY_ID, rootMessageId: ROOT_ID, createdAt: null }), '[in #a3f9c1]')
  assert.equal(threadLabelOf({ id: ROOT_ID, createdAt: new Date(Number.NaN) }), '[#a3f9c1]')
})
