import assert from 'node:assert/strict'
import type { Channel, PrismaClient } from '@prisma/client'
import { parseHistoryCursor, runMessageHistoryTool } from '../../src/run/pa-tools/message-history.js'
import { runReaderKey } from '../../src/run/pa-tools/message-thread-reader.js'
import type { BuiltinToolRuntimeContext } from '../../src/run/tool-types.js'
import {
  agentRun, bodiesOf, cursorOf, NOT_READABLE, personRun, withHistoryFixture, type HistoryFixture,
} from './agent-history-fixture.js'

// `message_history` without a `threadId` pages a room. It admits exactly the
// threads the exact-thread read admits (`agent-thread-history.test.ts`),
// filtered inside the page query, so a hidden thread never takes a slot.
// Each case here returned the hidden rows before the page read shared that rule.

/** Every message body on one page of a room. */
const pageOf = async (context: BuiltinToolRuntimeContext, room: Channel): Promise<string[]> =>
  bodiesOf((await runMessageHistoryTool(context, { channelId: room.id, limit: 50 })).outputPreview)

/** A room the reader may not page reads exactly like one out of its reach. */
const assertRefused = async (context: BuiltinToolRuntimeContext, rooms: Record<string, Channel>) => {
  const notRefused: string[] = []
  for (const [label, room] of Object.entries(rooms)) {
    const result = await runMessageHistoryTool(context, { channelId: room.id })
    if (result.outputPreview !== NOT_READABLE) notRefused.push(label)
  }
  assert.deepEqual(notRefused, [], 'each is refused in the words an unreachable room gets')
  assert.deepEqual(context.consumedSources!.list(), [])
  assert.deepEqual(context.consumedSources!.privateConversationSources(), [])
}

const SNAPSHOTS_ROOM = [
  'said in another thread of the room', 'Thanks for the numbers',
  'Thursday snapshot', 'Wednesday snapshot', 'Tuesday snapshot', 'Monday snapshot',
]

withHistoryFixture('a person pages a public room without another person\'s private agent', async (prisma, pool, s) => {
  const quinn = await personRun(prisma, pool, s, s.otherPersonId, s.rooms.snapshots)
  assert.deepEqual(await pageOf(quinn, s.rooms.snapshots), SNAPSHOTS_ROOM)

  // Its owner reads it, and her answer is stamped as hers.
  const petra = await personRun(prisma, pool, s, s.personId, s.rooms.snapshots)
  assert.deepEqual(await pageOf(petra, s.rooms.snapshots), ['secret in privateAgentPublic', ...SNAPSHOTS_ROOM])
  assert.ok(petra.consumedSources!.list().some((scope) =>
    scope.scopeType === 'agent' && scope.scopeId === s.privateAgent.id))
})

withHistoryFixture('a person cannot page a mailbox room their mailbox access refuses', async (prisma, pool, s) => {
  const quinn = await personRun(prisma, pool, s, s.otherPersonId, s.rooms.snapshots)
  await assertRefused(quinn, { 'Petra\'s private mailbox room': s.rooms.privateMailRoom })

  const petra = await personRun(prisma, pool, s, s.personId, s.rooms.snapshots)
  assert.deepEqual(await pageOf(petra, s.rooms.privateMailRoom), ['secret in privateMail'])
})

withHistoryFixture('a person cannot page a deleted room or a dashboard chat', async (prisma, pool, s) => {
  const quinn = await personRun(prisma, pool, s, s.otherPersonId, s.rooms.snapshots)
  await assertRefused(quinn, { 'a deleted room': s.rooms.deleted, 'a dashboard chat': s.rooms.dashboardChat })
  assert.deepEqual(await pageOf(quinn, s.rooms.snapshots), SNAPSHOTS_ROOM)
})

withHistoryFixture('an agent run pages only a room\'s own threads and its own conversations', async (prisma, pool, s) => {
  const agent = agentRun(prisma, pool, s, s.rooms.snapshots, s.teamA.id)
  assert.deepEqual(await pageOf(agent, s.rooms.planning), ['The planning room general line', 'Petra asked for the plan'])
  assert.deepEqual(await pageOf(agent, s.rooms.snapshots), SNAPSHOTS_ROOM)

  // A person in the same room still sees the other agent's conversation with her.
  const petra = await personRun(prisma, pool, s, s.personId, s.rooms.planning)
  assert.ok((await pageOf(petra, s.rooms.planning)).includes('secret in otherAgentConversation'))
})

withHistoryFixture('an agent run cannot page a deleted, dashboard, mail or Clients room', async (prisma, pool, s) => {
  const agent = agentRun(prisma, pool, s, s.rooms.snapshots, s.teamA.id)
  await assertRefused(agent, {
    'a deleted room': s.rooms.deleted,
    'a dashboard chat': s.rooms.dashboardChat,
    'its own mail room': s.rooms.mailRoom,
    'a person\'s private mailbox room': s.rooms.privateMailRoom,
    'a Clients activity room': s.rooms.clientsRoom,
  })
  assert.deepEqual(await pageOf(agent, s.rooms.snapshots), SNAPSHOTS_ROOM)
})

withHistoryFixture('the Personal Assistant pages its owner\'s home and the rooms she can read', async (prisma, pool, s) => {
  const assistant = (room: Channel) => personRun(prisma, pool, s, s.personId, room, 'assistant')
  assert.deepEqual(await pageOf(await assistant(s.rooms.home), s.rooms.home), ['Petra asked her assistant'])
  assert.deepEqual(await pageOf(await assistant(s.rooms.home), s.rooms.snapshots),
    ['secret in privateAgentPublic', ...SNAPSHOTS_ROOM])
  assert.deepEqual(await pageOf(await assistant(s.rooms.home), s.rooms.privateMailRoom), ['secret in privateMail'])
})

/**
 * Every page of a room, two rows at a time, as the reader gets them. A sealed
 * cursor differs on every seal, so each page shows the position it continues
 * from instead.
 */
const pagesOf = async (context: BuiltinToolRuntimeContext, room: Channel): Promise<string[]> => {
  const pages: string[] = []
  const scope = { reader: runReaderKey(context), channelId: room.id, threadId: null, mine: false }
  let before: string | undefined
  for (let page = 0; page < 10; page += 1) {
    const { outputPreview } = await runMessageHistoryTool(context, {
      channelId: room.id, limit: 2, ...(before ? { before } : {}),
    })
    const next = cursorOf(outputPreview)
    const position = next ? parseHistoryCursor(context.run.id, scope, next) : null
    pages.push(next && position
      ? outputPreview.replace(next, `${position.createdAt.toISOString()}|${position.id}`)
      : outputPreview)
    if (!next) break
    before = next
  }
  return pages
}

const addHiddenThreads = async (prisma: PrismaClient, s: HistoryFixture) => {
  const privateThread = await prisma.thread.create({ data: {
    channelId: s.rooms.ledger.id, agentId: s.privateAgent.id,
  } })
  const otherThread = await prisma.thread.create({ data: {
    channelId: s.rooms.ledger.id, agentId: s.otherAgent.id, startedByUserId: s.personId,
  } })
  // Newer than every visible row, between each pair, and on a visible row's own millisecond.
  for (const minute of [21, 23, 24, 25, 27, 29, 31]) {
    await s.post(privateThread.id, `hidden private ${minute}`, minute, { role: 'user', agentId: null, userId: s.personId })
    await s.post(otherThread.id, `hidden other ${minute}`, minute, { agentId: s.otherAgent.id })
  }
}

withHistoryFixture('hidden threads never take a page slot or move the cursor', async (prisma, pool, s) => {
  for (const minute of [20, 22, 24, 26, 28]) await s.post(s.threads.ledger.id, `ledger entry ${minute}`, minute)
  const readers = {
    person: await personRun(prisma, pool, s, s.otherPersonId, s.rooms.snapshots),
    agent: agentRun(prisma, pool, s, s.rooms.snapshots, s.teamA.id),
  }
  const before = {
    person: await pagesOf(readers.person, s.rooms.ledger), agent: await pagesOf(readers.agent, s.rooms.ledger),
  }
  assert.equal(before.person.length, 3)
  assert.match(before.person[0]!, /newest first \(2\)/)

  await addHiddenThreads(prisma, s)
  assert.deepEqual(await pagesOf(readers.person, s.rooms.ledger), before.person)
  assert.deepEqual(await pagesOf(readers.agent, s.rooms.ledger), before.agent)
  // The rows are there: their owner pages them.
  const petra = await personRun(prisma, pool, s, s.personId, s.rooms.snapshots)
  assert.equal((await pageOf(petra, s.rooms.ledger)).filter((body) => body.startsWith('hidden')).length, 14)
})

withHistoryFixture('a cursor continues only the read that returned it', async (prisma, pool, s) => {
  for (const minute of [20, 22, 24]) await s.post(s.threads.ledger.id, `ledger entry ${minute}`, minute)
  const quinn = await personRun(prisma, pool, s, s.otherPersonId, s.rooms.snapshots)
  const first = await runMessageHistoryTool(quinn, { channelId: s.rooms.ledger.id, limit: 2 })
  const before = cursorOf(first.outputPreview)!
  assert.ok(before)
  // It continues its own read.
  assert.match((await runMessageHistoryTool(quinn, { channelId: s.rooms.ledger.id, limit: 2, before })).outputPreview,
    /ledger entry 20/)

  const refused = /before must be the nextBefore value the previous page of this same read returned\./
  const replays: Record<string, () => Promise<unknown>> = {
    'in another room': () => runMessageHistoryTool(quinn, { channelId: s.rooms.snapshots.id, limit: 2, before }),
    'for one thread of the room': () => runMessageHistoryTool(quinn, {
      threadId: s.threads.ledger.id, limit: 2, before,
    }),
    'for the agent\'s own messages': () => runMessageHistoryTool(quinn, {
      channelId: s.rooms.ledger.id, limit: 2, mine: true, before,
    }),
    'by another person\'s run': async () => runMessageHistoryTool(
      await personRun(prisma, pool, s, s.personId, s.rooms.snapshots),
      { channelId: s.rooms.ledger.id, limit: 2, before }),
    'by a run with nobody behind it': () => runMessageHistoryTool(
      agentRun(prisma, pool, s, s.rooms.snapshots, s.teamA.id), { channelId: s.rooms.ledger.id, limit: 2, before }),
  }
  for (const [label, replay] of Object.entries(replays)) await assert.rejects(replay(), refused, label)
})
