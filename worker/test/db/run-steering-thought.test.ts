import assert from 'node:assert/strict'

import type { PrismaClient } from '@prisma/client'

import { CONVERSATION_UPDATE_INSTRUCTION } from '../../src/run/execute/run-arrivals.js'
import { STEERING_INSTRUCTION } from '../../src/run/execute/run-steering.js'
import {
  catalogTurn,
  killedAtTheCheckpoint,
  startOneOnOneHarness,
  type OneOnOneHarness,
  type OneOnOneRoom,
} from './one-on-one-run-fixture.js'
import { runDatabaseTest } from './support.js'

// A thought steer (docs/standards/tech-and-run-budgets.md → "A message reaches
// a working run"): what a person types into a run's thought process is
// addressed to that run alone. The run takes it at the same boundary and by the
// same claim as a chat steer, in one arrival order with them, and the thought
// log keeps one `message` chunk per steer it read. One it never read is marked
// with why when the run ends. Through the real run executor; only inference is
// the mock provider.

process.env['NESSIE_RUN_DRAIN_GRACE_MS'] = '1'

let harness: OneOnOneHarness | null = null
const useHarness = async (): Promise<OneOnOneHarness> => {
  harness ??= await startOneOnOneHarness()
  return harness
}

const messageChunks = (prisma: PrismaClient, runId: string) =>
  prisma.runThinkingChunk.findMany({ where: { kind: 'message', runId }, orderBy: { id: 'asc' } })

const occurrences = (haystack: string, needle: string): number => haystack.split(needle).length - 1

const inputOf = (prisma: PrismaClient, id: string) => prisma.runSteeringInput.findUniqueOrThrow({ where: { id } })

const working = (prisma: PrismaClient, room: OneOnOneRoom, messageId: string) =>
  prisma.messageReaction.count({ where: { agentId: room.agentId, emoji: '👀', messageId } })

const FIRST = 'Nejdřív jen Q3, prosím.'
const CHAT = 'Skip step four, the Makita receipt is personal.'
const LAST = 'nvm do Q4 aswell'
const LATE = 'Und die Reisekosten?'

runDatabaseTest('thought and chat steers are read together, in arrival order, one thought-log chunk each', async (t) => {
  const h = await useHarness()
  const room = await h.seedRoom(t)
  const requester = room.people[0]!
  const started = await h.startRun(room, 'Sort last quarter\'s receipts into business and personal.')
  const ids: Record<string, string> = {}
  h.script(
    [catalogTurn('Going through the receipts.', 'thought-order-catalog'), { text: 'Q3 and Q4 sorted.' },
      { text: 'Q3 and Q4 sorted, including travel.' }],
    async (_body, index) => {
      if (index === 0) {
        ids['chat'] = await h.sendWhileWorking(room, { content: CHAT })
        const sentAt = (await h.prisma.message.findUniqueOrThrow({ where: { id: ids['chat'] } })).createdAt.getTime()
        ids['first'] = await h.thoughtSteer(started.runId, {
          content: FIRST, createdAt: new Date(sentAt - 1_000), userId: requester,
        })
        ids['last'] = await h.thoughtSteer(started.runId, {
          content: LAST, createdAt: new Date(sentAt + 1_000), userId: requester,
        })
      }
      // Written during the proposed answer, before the final steering check.
      if (index === 1) ids['late'] = await h.thoughtSteer(started.runId, { content: LATE, userId: requester })
    },
  )

  await h.executeRunJob(h.pipeline.deps, started.payload, { attempt: 1, maxAttempts: 3 })

  assert.equal((await h.prisma.run.findUniqueOrThrow({ where: { id: started.runId } })).status, 'completed')
  assert.equal(h.requests.length, 3)
  const next = h.requests[1]!
  const at = [STEERING_INSTRUCTION.slice(0, 40), FIRST, CHAT, LAST].map((text) => next.indexOf(text))
  assert.ok(at.every((position) => position >= 0), 'the framing and all three steers are in the next request')
  assert.deepEqual([...at].sort((a, b) => a - b), at, 'framed once, then in the order they were written')
  assert.ok(!next.includes(LATE))
  assert.equal(h.requests[2]!.split(LATE).length, 2, 'the last steer is read exactly once')

  // One chunk per steer, in arrival order, each pointing where it came from.
  const chunks = await messageChunks(h.prisma, started.runId)
  assert.deepEqual(chunks.map((chunk) => [chunk.content, chunk.messageId]), [
    [FIRST, null], [CHAT, ids['chat']], [LAST, null], [LATE, null],
  ])
  for (const [key, chunk] of [['first', chunks[0]!], ['last', chunks[2]!], ['late', chunks[3]!]] as const) {
    const input = await inputOf(h.prisma, ids[key]!)
    assert.ok(input.takenAt, `${key} is marked read`)
    assert.equal(input.chunkId, chunk.id, `${key} names the chunk it was read as`)
    assert.equal(input.droppedAt, null)
  }
  // Announced after the claim, by id and pointer and never by the words.
  assert.deepEqual(h.sse.filter((event) => event.event === 'stream.thinking.message').map((event) => event.data), [
    { chunkId: chunks[0]!.id.toString(), messageId: null, runId: started.runId },
    { chunkId: chunks[1]!.id.toString(), messageId: ids['chat'], runId: started.runId },
    { chunkId: chunks[2]!.id.toString(), messageId: null, runId: started.runId },
    { chunkId: chunks[3]!.id.toString(), messageId: null, runId: started.runId },
  ])
  // Only the chat message carries the working marker; a thought steer has none to carry.
  assert.equal(await working(h.prisma, room, ids['chat']!), 1)

  // Delivery cleanup preserves every read, including the last boundary.
  await h.deliver(started.runId)
  for (const key of ['first', 'last', 'late']) {
    const input = await inputOf(h.prisma, ids[key]!)
    assert.ok(input.takenAt)
    assert.equal(input.droppedAt, null, `${key} was read, so it never gets both outcomes`)
  }
  assert.equal(await h.prisma.run.count({ where: { threadId: room.threadId } }), 1)
})

runDatabaseTest('in a room with another person a thought steer reaches the main-chat run a chat message only informs', async (t) => {
  const h = await useHarness()
  const room = await h.seedRoom(t, 2)
  const started = await h.startRun(room, 'Sort last quarter\'s receipts into business and personal.')
  const ids: Record<string, string> = {}
  h.script(
    [catalogTurn('Going through the receipts.', 'thought-shared-catalog'), { text: 'Sorted.' }],
    async (_body, index) => {
      if (index !== 0) return
      ids['chat'] = await h.sendWhileWorking(room, { content: CHAT })
      ids['thought'] = await h.thoughtSteer(started.runId, { content: FIRST, userId: room.people[0]! })
    },
  )

  await h.executeRunJob(h.pipeline.deps, started.payload, { attempt: 1, maxAttempts: 3 })

  assert.ok(h.requests[1]!.includes(FIRST), 'addressed to the run, so no room gate applies')
  // The main chat of a shared room is read, as everything that arrives is,
  // and framed as context; it is not this run's to answer, so it still waits.
  assert.ok(h.requests[1]!.includes(CHAT))
  assert.ok(h.requests[1]!.includes(CONVERSATION_UPDATE_INSTRUCTION.slice(0, 40)))
  assert.ok((await inputOf(h.prisma, ids['thought']!)).takenAt)
  assert.deepEqual((await h.prisma.runThreadPendingMessage.findMany({ where: { threadId: room.threadId } }))
    .map((row) => row.messageId), [ids['chat']])
  assert.equal(await working(h.prisma, room, ids['chat']!), 0)
  // It carries no lineage, so the answer is the room's as before.
  const [answer] = await h.prisma.message.findMany({
    where: { role: 'assistant', threadId: room.threadId }, include: { basisScopes: true },
  })
  assert.deepEqual(answer?.basisScopes, [])
  await h.deliver(started.runId)
})

runDatabaseTest('a claim that does not commit leaves no chunk and announces nothing; the successor reads each steer once', async (t) => {
  const h = await useHarness()
  const room = await h.seedRoom(t)
  const started = await h.startRun(room, 'Reconcile the bank feed against the bills.')
  const ids: Record<string, string> = {}
  h.script(
    [
      catalogTurn('Opening the bank feed.', 'thought-crash-first'),
      catalogTurn('Matching the bills.', 'thought-crash-second', { cursor: 0 }),
      { text: 'Reconciled, without step four.' },
    ],
    async (_body, index) => {
      if (index !== 0) return
      ids['chat'] = await h.sendWhileWorking(room, { content: CHAT })
      ids['thought'] = await h.thoughtSteer(started.runId, { content: LAST, userId: room.people[0]! })
    },
  )

  const abort = new AbortController()
  await assert.rejects(
    () => h.executeRunJob(
      { ...h.pipeline.deps, prisma: killedAtTheCheckpoint(h.pipeline.prisma, () => abort.abort()) },
      started.payload,
      { attempt: 1, maxAttempts: 3 },
      { signal: abort.signal },
    ),
    (error: unknown) => error instanceof h.RunDrainedError,
  )

  assert.deepEqual(await messageChunks(h.prisma, started.runId), [], 'no chunk outlives the rolled-back claim')
  assert.ok(h.sse.every((event) => event.event !== 'stream.thinking.message'), 'and nothing was announced')
  const thought = await inputOf(h.prisma, ids['thought']!)
  assert.equal(thought.takenAt, null)
  assert.equal(thought.droppedAt, null, 'still waiting for the run')
  assert.deepEqual((await h.prisma.runThreadPendingMessage.findMany({ where: { threadId: room.threadId } }))
    .map((row) => row.messageId), [ids['chat']])

  // The successor answers the re-entered batch from its record and takes both
  // at the iteration top that follows, before its first request; each is then
  // in its transcript, so every request holds each exactly once.
  const before = h.requests.length
  await h.executeRunJob(h.pipeline.deps, started.payload, { attempt: 2, maxAttempts: 3 })

  assert.equal((await h.prisma.run.findUniqueOrThrow({ where: { id: started.runId } })).status, 'completed')
  const successor = h.requests.slice(before)
  assert.ok(successor.length >= 2, 'the successor asked the model more than once')
  for (const text of [CHAT, LAST]) {
    for (const request of successor) assert.equal(occurrences(request, text), 1, `offered once: ${text}`)
  }
  const chunks = await messageChunks(h.prisma, started.runId)
  assert.deepEqual(chunks.map((chunk) => chunk.messageId), [ids['chat'], null])
  assert.equal((await inputOf(h.prisma, ids['thought']!)).chunkId, chunks[1]!.id)
  await h.deliver(started.runId)
})

runDatabaseTest('harness teardown', async () => {
  if (!harness) return
  await harness.close()
  harness = null
})
