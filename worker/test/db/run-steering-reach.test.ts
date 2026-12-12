import assert from 'node:assert/strict'

import type { PrismaClient } from '@prisma/client'

import { CONVERSATION_UPDATE_INSTRUCTION } from '../../src/run/execute/run-arrivals.js'
import {
  catalogTurn,
  startOneOnOneHarness,
  type OneOnOneHarness,
  type OneOnOneRoom,
} from './one-on-one-run-fixture.js'
import { runDatabaseTest } from './support.js'

// The reach of a chat steer (docs/standards/tech-and-run-budgets.md → "A
// message reaches a working run"): a working run takes its requester's message
// in its own exchange — the reply thread it answers in, in any room, or the
// main chat of a one-on-one room — as a steer it answers. Everything else that
// arrives — another thread, the main chat of a threaded run, another sender —
// it reads as context and does not answer: no working marker, and the message
// still waits to drain into a run of its own. Through the real run executor;
// only inference is the mock provider, and every request it receives is
// recorded.

process.env['NESSIE_RUN_DRAIN_GRACE_MS'] = '1'

let harness: OneOnOneHarness | null = null
const useHarness = async (): Promise<OneOnOneHarness> => {
  harness ??= await startOneOnOneHarness()
  return harness
}

const waiting = async (prisma: PrismaClient, room: OneOnOneRoom): Promise<string[]> =>
  (await prisma.runThreadPendingMessage.findMany({ where: { threadId: room.threadId }, orderBy: { seq: 'asc' } }))
    .map((row) => row.messageId)

const working = (prisma: PrismaClient, room: OneOnOneRoom, messageId: string) =>
  prisma.messageReaction.count({ where: { agentId: room.agentId, emoji: '👀', messageId } })

const messageChunks = (prisma: PrismaClient, runId: string) =>
  prisma.runThinkingChunk.findMany({ where: { kind: 'message', runId }, orderBy: { id: 'asc' } })

const REPLY = 'jen pro tým v Brně — a bez té vrtačky, prosím'

runDatabaseTest('a room with another person: the run answering in a thread takes its requester\'s reply there and reads the rest', async (t) => {
  const h = await useHarness()
  const room = await h.seedRoom(t, 2)
  const [requester, colleague] = room.people as [string, string]
  // The shared-room default: the answer threads under the message it answers.
  const started = await h.startRun(room, 'Kolik stojí licence pro celý tým?', { replyPlacement: 'thread' })
  const elsewhere = await h.post(room, { content: 'A co faktura za březen?', userId: colleague })
  const sent: Record<string, string> = {}
  h.script(
    [catalogTurn('Looking up the licences.', 'reach-shared-catalog'), { text: 'Brno only: 14 seats.' }],
    async (_body, index) => {
      if (index !== 0) return
      sent['reply'] = await h.sendWhileWorking(room, { content: REPLY, rootMessageId: started.messageId })
      sent['colleague'] = await h.sendWhileWorking(room, {
        content: 'Use the 2024 price list.', rootMessageId: started.messageId, userId: colleague,
      })
      sent['topLevel'] = await h.sendWhileWorking(room, { content: 'also chek the VAT pls' })
      sent['otherThread'] = await h.sendWhileWorking(room, { content: 'Tohle patří jinam.', rootMessageId: elsewhere })
    },
  )

  await h.executeRunJob(h.pipeline.deps, started.payload, { attempt: 1, maxAttempts: 3 })

  const run = await h.prisma.run.findUniqueOrThrow({ where: { id: started.runId } })
  assert.equal(run.status, 'completed')
  assert.equal(run.replyRootMessageId, started.messageId)
  // A threaded run steers too, so its stored requester is no longer null.
  assert.equal(run.steeringRequesterUserId, requester)
  assert.equal(h.requests.length, 2)
  const next = h.requests[1]!
  assert.ok(next.includes(REPLY), 'the reply in the run\'s own thread is in its next request')
  assert.ok(next.includes(CONVERSATION_UPDATE_INSTRUCTION.slice(0, 40)), 'framed as arriving while it worked')
  const others = ['Use the 2024 price list.', 'also chek the VAT pls', 'Tohle patří jinam.']
  for (const other of others) assert.ok(next.includes(other), `read as context: ${other}`)
  const at = [REPLY, ...others].map((text) => next.indexOf(text))
  assert.deepEqual([...at].sort((a, b) => a - b), at, 'in the order they arrived')
  // Read is not taken: the rest still wait for a run of their own, unmarked.
  assert.deepEqual(await waiting(h.prisma, room), [sent['colleague'], sent['topLevel'], sent['otherThread']])
  assert.equal(await working(h.prisma, room, sent['reply']!), 1, 'the taken reply carries the working marker')
  for (const key of ['colleague', 'topLevel', 'otherThread']) {
    assert.equal(await working(h.prisma, room, sent[key]!), 0, `${key} is context, not a steer`)
  }

  // The thought log holds everything it read, where it read it, and the
  // stream announces each chunk without its words.
  const chunks = await messageChunks(h.prisma, started.runId)
  assert.deepEqual(chunks.map((chunk) => [chunk.content, chunk.messageId]), [
    [REPLY, sent['reply']], [others[0], sent['colleague']], [others[1], sent['topLevel']], [others[2], sent['otherThread']],
  ])
  const announced = h.sse.filter((event) => event.event === 'stream.thinking.message')
  assert.deepEqual(announced.map((event) => event.data), chunks.map((chunk) => ({
    chunkId: chunk.id.toString(), messageId: chunk.messageId, runId: started.runId,
  })))

  await h.deliver(started.runId)
  const runs = await h.prisma.run.findMany({ where: { threadId: room.threadId } })
  assert.ok(runs.every((each) => each.triggerMessageId !== sent['reply']), 'no follow-up run answers the taken reply')
})

runDatabaseTest('a one-on-one room: a run answering in an earlier thread takes a reply there; a top-level message is read and waits', async (t) => {
  const h = await useHarness()
  const room = await h.seedRoom(t)
  const earlier = await h.post(room, { content: 'Reconcile September.' })
  // The trigger is a reply in that thread, so the answer lands there too.
  const started = await h.startRun(room, 'And now October, same way.', { rootMessageId: earlier })
  const sent: Record<string, string> = {}
  h.script(
    [catalogTurn('Opening October.', 'reach-dm-catalog'), { text: 'October reconciled, minus the drill.' }],
    async (_body, index) => {
      if (index !== 0) return
      sent['topLevel'] = await h.sendWhileWorking(room, { content: 'Unrelated: book the dentist.' })
      sent['reply'] = await h.sendWhileWorking(room, { content: 'Skip the Makita drill.', rootMessageId: earlier })
    },
  )

  await h.executeRunJob(h.pipeline.deps, started.payload, { attempt: 1, maxAttempts: 3 })

  const run = await h.prisma.run.findUniqueOrThrow({ where: { id: started.runId } })
  assert.equal(run.replyRootMessageId, earlier)
  assert.equal(run.steeringRequesterUserId, room.people[0])
  assert.ok(h.requests[1]!.includes('Skip the Makita drill.'))
  assert.ok(h.requests[1]!.includes('Unrelated: book the dentist.'),
    'a top-level message is not part of a threaded run\'s exchange, but the run reads it')
  assert.deepEqual(await waiting(h.prisma, room), [sent['topLevel']], 'and it waits for a run of its own')
  assert.equal(await working(h.prisma, room, sent['topLevel']!), 0)
  assert.deepEqual((await messageChunks(h.prisma, started.runId)).map((chunk) => chunk.messageId),
    [sent['topLevel'], sent['reply']], 'both read, in the order they arrived')
  await h.deliver(started.runId)
})

runDatabaseTest('harness teardown', async () => {
  if (!harness) return
  await harness.close()
  harness = null
})
