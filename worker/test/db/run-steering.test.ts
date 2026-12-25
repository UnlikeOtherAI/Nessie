import assert from 'node:assert/strict'
import { QueueRetryAfterError } from '@nessie/runtime'
import type { GoalBudgetState } from '@nessie/team-admin'

import type { PrismaClient } from '@prisma/client'

import {
  catalogTurn,
  killedAtTheCheckpoint,
  startOneOnOneHarness,
  type OneOnOneHarness,
  type OneOnOneRoom,
} from './one-on-one-run-fixture.js'
import { runDatabaseTest } from './support.js'

// A message reaches a working run (docs/standards/tech-and-run-budgets.md →
// "A message reaches a working run"). In a person's own conversation with one
// agent, what they send while the agent works is given to that run at its next
// boundary, and its one final message answers everything; anywhere else the
// message waits and drains into a run of its own, as it always has. Every run
// here goes through the real run executor; only inference is the mock
// provider, and every request it receives is recorded.

// The drain must not sit through a slow inference once a crash is simulated.
process.env['NESSIE_RUN_DRAIN_GRACE_MS'] = '1'

const STEER = 'Skip step four, the Makita receipt is personal.'

let harness: OneOnOneHarness | null = null
const useHarness = async (): Promise<OneOnOneHarness> => {
  harness ??= await startOneOnOneHarness()
  return harness
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

const runsIn = (prisma: PrismaClient, room: OneOnOneRoom) =>
  prisma.run.findMany({ where: { threadId: room.threadId }, orderBy: { createdAt: 'asc' } })

const steeredEvents = (prisma: PrismaClient, taskId: string) =>
  prisma.taskEvent.findMany({ where: { eventType: 'run.steered', taskId } })

const waiting = (prisma: PrismaClient, room: OneOnOneRoom) =>
  prisma.runThreadPendingMessage.findMany({ where: { threadId: room.threadId } })

const working = (prisma: PrismaClient, room: OneOnOneRoom, messageId: string) =>
  prisma.messageReaction.count({ where: { agentId: room.agentId, emoji: '👀', messageId } })

const occurrences = (haystack: string, needle: string): number => haystack.split(needle).length - 1

const answers = (prisma: PrismaClient, room: OneOnOneRoom) =>
  prisma.message.findMany({ where: { role: 'assistant', threadId: room.threadId } })

runDatabaseTest('T1: one person and one agent — a message sent mid-run joins that run and is answered once', async (t) => {
  const h = await useHarness()
  const room = await h.seedRoom(t)
  const started = await h.startRun(room, 'Sort last quarter\'s receipts into business and personal.')
  let steerId = ''
  h.script(
    [catalogTurn('Going through the receipts.', 'steer-t1-catalog'), { text: 'Done, and step four is skipped.' }],
    async (_body, index) => {
      if (index === 0) steerId = await h.sendWhileWorking(room, { content: STEER })
    },
  )

  await h.executeRunJob(h.pipeline.deps, started.payload, { attempt: 1, maxAttempts: 3 })

  assert.equal(h.requests.length, 2)
  assert.ok(!h.requests[0]!.includes(STEER), 'the run started before the message was sent')
  assert.ok(h.requests[1]!.includes(STEER), 'the message is in the run\'s next model request')
  const run = await h.prisma.run.findUniqueOrThrow({ where: { id: started.runId } })
  assert.equal(run.status, 'completed')
  // Who the run took steers from is stored by its claim and announced on its
  // bubble, the one answer every surface compares with the viewer.
  assert.equal(run.steeringRequesterUserId, room.people[0])
  assert.equal(h.sse.find((event) => event.event === 'stream.start')?.data.steeringRequesterUserId, room.people[0])
  assert.deepEqual((await answers(h.prisma, room)).map((message) => message.content), ['Done, and step four is skipped.'])
  assert.deepEqual(await waiting(h.prisma, room), [], 'the run took the waiting message')
  const events = await steeredEvents(h.prisma, started.taskId)
  assert.deepEqual(events.map((event) => (event.payload as { messageIds: string[] }).messageIds), [[steerId]])
  assert.equal(await working(h.prisma, room, steerId), 1, 'the taken message is marked as worked on')
  // What an open chat sees: one bubble for the whole exchange, and the 👀
  // landing on the message the moment the run takes it.
  assert.equal(h.sse.filter((event) => event.event === 'stream.start').length, 1)
  assert.ok(h.sse.some((event) => event.event === 'message.reaction'
    && event.data.messageId === steerId && event.data.emoji === '👀'
    && (event.data.mutation as { operation: string }).operation === 'upsert'))

  // The run's end: its outbox job takes the markers off and drains the
  // conversation, which has nothing left to answer.
  await h.deliver(started.runId)
  assert.equal((await runsIn(h.prisma, room)).length, 1, 'no second run answers the message')
  assert.equal(await working(h.prisma, room, steerId), 0)
  assert.equal(await working(h.prisma, room, started.messageId), 0)
  assert.ok(h.sse.some((event) => event.event === 'stream.done' && event.data.runId === started.runId))
  assert.equal(h.sse.filter((event) => event.event === 'stream.start').length, 1, 'and no second bubble')
})

// The claim of the waiting rows and the checkpoint holding their turns are one
// transaction; `killedAtTheCheckpoint` kills the worker between the two.

runDatabaseTest('T2: a worker killed between taking the message and checkpointing it answers it exactly once', async (t) => {
  const h = await useHarness()
  const room = await h.seedRoom(t)
  const started = await h.startRun(room, 'Reconcile the bank feed against the bills.')
  let steerId = ''
  h.script(
    [
      catalogTurn('Opening the bank feed.', 'steer-t2-first'),
      catalogTurn('Matching the bills.', 'steer-t2-second', { cursor: 0 }),
      { text: 'Reconciled, without step four.' },
    ],
    async (_body, index) => {
      if (index === 0) steerId = await h.sendWhileWorking(room, { content: STEER })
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

  // Nothing of the claim landed: the message is still waiting, and the
  // transcript a successor resumes from does not hold it.
  assert.equal(h.requests.length, 1)
  assert.deepEqual((await waiting(h.prisma, room)).map((row) => row.messageId), [steerId])
  assert.deepEqual(await steeredEvents(h.prisma, started.taskId), [])
  const crashState = await h.loadCrashCheckpoint(started.runId)
  assert.ok(crashState, 'the successor has a checkpoint to resume from')
  assert.ok(!JSON.stringify(crashState.messages).includes(STEER))

  // A successor takes the run over in place: it answers the re-entered batch
  // from its record and takes the message at the iteration top that follows,
  // before its first request. From there the message is in its transcript, so
  // every request holds it exactly once — taken once, never offered twice.
  const before = h.requests.length
  await h.executeRunJob(h.pipeline.deps, started.payload, { attempt: 2, maxAttempts: 3 })

  assert.equal((await h.prisma.run.findUniqueOrThrow({ where: { id: started.runId } })).status, 'completed')
  const successor = h.requests.slice(before)
  assert.ok(successor.length >= 2, 'the successor asked the model more than once')
  for (const request of successor) assert.equal(occurrences(request, STEER), 1, 'offered once in every request')
  assert.deepEqual((await answers(h.prisma, room)).map((message) => message.content), ['Reconciled, without step four.'])
  assert.deepEqual(await waiting(h.prisma, room), [])
  assert.equal((await steeredEvents(h.prisma, started.taskId)).length, 1)
  await h.deliver(started.runId)
  assert.equal((await runsIn(h.prisma, room)).length, 1, 'and no second run answers it')
})

runDatabaseTest('T2: a drained worker resumes its claimed message after the in-flight liability settles', async (t) => {
  const h = await useHarness()
  const room = await h.seedRoom(t)
  const started = await h.startRun(room, 'Draft the bills for the Amazon orders.')
  let steerId = ''
  const abort = new AbortController()
  h.script(
    [
      catalogTurn('Reading the orders.', 'steer-t2b-catalog'),
      // Long enough that the drain lands while the model is still answering.
      { latencyMs: 2_000, text: 'Drafted, without the drill.' },
    ],
    async (_body, index) => {
      if (index === 0) steerId = await h.sendWhileWorking(room, { content: STEER })
      if (index === 1) {
        assert.equal((await steeredEvents(h.prisma, started.taskId)).length, 1)
        abort.abort() // The provider request is already reserved; drain cannot release its liability.
      }
    },
  )

  await assert.rejects(
    () => h.executeRunJob(h.pipeline.deps, started.payload, { attempt: 1, maxAttempts: 3 }, { signal: abort.signal }),
    (error: unknown) => error instanceof h.RunDrainedError,
  )
  assert.deepEqual(await waiting(h.prisma, room), [], 'the claim committed')
  const crashState = await h.loadCrashCheckpoint(started.runId)
  assert.ok(crashState && JSON.stringify(crashState.messages).includes(STEER), 'and its turn is durable')

  const budget = async () => (await h.prisma.run.findUniqueOrThrow({ where: { id: started.runId },
    select: { goalBudgetState: true } })).goalBudgetState as unknown as GoalBudgetState
  const held = await budget()
  assert(held.reservations.some(reservation => reservation.state === 'reserved'))
  const requestsBefore = h.requests.length
  await assert.rejects(() => h.executeRunJob(h.pipeline.deps, started.payload, { attempt: 2, maxAttempts: 3 }),
    (error: unknown) => error instanceof QueueRetryAfterError)
  assert.equal(h.requests.length, requestsBefore, 'held capacity cannot dispatch another provider call')
  // This is a live draining executor, not an OS process kill: its outstanding
  // request completes and writes authoritative usage. A lost/unknown receipt stays blocked.
  const deadline = Date.now() + 15000
  let settled = await budget()
  while (settled.reservations.some(reservation => reservation.state === 'reserved') && Date.now() < deadline) {
    await sleep(20)
    settled = await budget()
  }
  assert(settled.reservations.every(reservation => ['confirmed', 'unused'].includes(reservation.state)))
  assert.equal(settled.createdAt, held.createdAt)
  assert.equal(settled.reservations.length, held.reservations.length)
  assert(settled.reservations.reduce((sum, reservation) => sum + reservation.calls, 0) >= 2)
  await h.executeRunJob(h.pipeline.deps, started.payload, { attempt: 3, maxAttempts: 4 })
  const resumedBudget = await budget()
  assert.equal(resumedBudget.createdAt, held.createdAt)
  assert.deepEqual(resumedBudget.reservations.slice(0, settled.reservations.length), settled.reservations)

  assert.equal((await h.prisma.run.findUniqueOrThrow({ where: { id: started.runId } })).status, 'completed')
  assert.ok(h.requests.slice(requestsBefore).every((request) => request.includes(STEER)), 'the successor holds it')
  assert.deepEqual((await answers(h.prisma, room)).map((message) => message.content), ['Drafted, without the drill.'])
  assert.equal((await steeredEvents(h.prisma, started.taskId)).length, 1, 'taken once, never again')
  assert.ok(steerId)
  await h.deliver(started.runId)
  assert.equal((await runsIn(h.prisma, room)).length, 1)
})

runDatabaseTest('T3: a room with a second person — the message is read, waits and drains as it always has', async (t) => {
  const h = await useHarness()
  const room = await h.seedRoom(t, 2)
  const started = await h.startRun(room, 'Sort last quarter\'s receipts into business and personal.')
  let steerId = ''
  h.script(
    [catalogTurn('Going through the receipts.', 'steer-t3-catalog'), { text: 'Sorted.' }],
    async (_body, index) => {
      if (index === 0) steerId = await h.sendWhileWorking(room, { content: STEER })
    },
  )

  await h.executeRunJob(h.pipeline.deps, started.payload, { attempt: 1, maxAttempts: 3 })

  assert.equal(h.requests.length, 2)
  // The working run reads it as context, as everything arriving in its
  // conversation is read; it does not take it, mark it or answer it.
  assert.ok(h.requests[1]!.includes(STEER), 'read while the run worked')
  assert.deepEqual((await waiting(h.prisma, room)).map((row) => row.messageId), [steerId])
  assert.deepEqual(await steeredEvents(h.prisma, started.taskId), [])
  assert.equal(await working(h.prisma, room, steerId), 0)

  await h.deliver(started.runId)
  const runs = await runsIn(h.prisma, room)
  assert.equal(runs.length, 2, 'the drain answers it with a run of its own')
  assert.equal(runs[1]!.triggerMessageId, steerId)
  assert.deepEqual(await waiting(h.prisma, room), [])
})

runDatabaseTest('T3: a message whose sources the room may not read is not taken; it drains into a run of its own', async (t) => {
  const h = await useHarness()
  const room = await h.seedRoom(t)
  const elsewhere = await h.prisma.channel.create({
    data: {
      label: 'board',
      organizationId: room.organizationId,
      projectId: room.projectId,
      slug: `board-${room.threadId}`,
      teamId: room.teamId,
      type: 'standard',
      visibility: 'private',
    },
  })
  const started = await h.startRun(room, 'Sort last quarter\'s receipts into business and personal.')
  let steerId = ''
  h.script(
    [catalogTurn('Going through the receipts.', 'steer-t3b-catalog'), { text: 'Sorted.' }],
    async (_body, index) => {
      if (index === 0) {
        steerId = await h.sendWhileWorking(room, {
          basis: [{ scopeId: elsewhere.id, scopeType: 'channel' }],
          content: STEER,
        })
      }
    },
  )

  await h.executeRunJob(h.pipeline.deps, started.payload, { attempt: 1, maxAttempts: 3 })

  assert.ok(h.requests.every((request) => !request.includes(STEER)))
  assert.deepEqual((await waiting(h.prisma, room)).map((row) => row.messageId), [steerId])
  const [answer] = await h.prisma.message.findMany({
    where: { role: 'assistant', threadId: room.threadId },
    include: { basisScopes: true },
  })
  assert.deepEqual(answer?.basisScopes, [], 'the working run\'s reply is not restricted by it')
  await h.deliver(started.runId)
  assert.equal((await runsIn(h.prisma, room)).at(-1)?.triggerMessageId, steerId)
})

runDatabaseTest('two same-chat messages during the last inference change one answer in place', async t => {
  const h = await useHarness()
  const room = await h.seedRoom(t)
  const started = await h.startRun(room, 'Spočítej září.')
  const updates = ['Přidej říjen.', 'v eurech pls']
  h.script([{ text: 'September only.' }, { text: 'September and October in euros.' }], async (_, index) => {
    if (index === 0) for (const content of updates) await h.sendWhileWorking(room, { content })
  })
  await h.executeRunJob(h.pipeline.deps, started.payload, { attempt: 1, maxAttempts: 3 })
  await h.deliver(started.runId)
  assert.equal(h.requests.length, 2)
  for (const steer of updates) assert.equal(occurrences(h.requests[1]!, steer), 1)
  assert.equal((await runsIn(h.prisma, room)).length, 1)
  assert.equal((await waiting(h.prisma, room)).length, 0)
  const messages = await answers(h.prisma, room)
  assert.deepEqual(messages.map(m => m.content), ['September and October in euros.'])
  const deltas = h.sse.filter(frame => frame.event === 'stream.delta')
  assert.ok(deltas.length)
  const stamp = (messages[0]!.metadata as { replyStartedAt: string }).replyStartedAt
  assert.ok(stamp)
  assert.ok(deltas.every(frame => frame.data.replyStartedAt === stamp))
})

runDatabaseTest('harness teardown', async () => {
  if (!harness) return
  await harness.close()
  harness = null
})
