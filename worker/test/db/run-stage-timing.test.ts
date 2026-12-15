import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import type { InvocationRecord } from '@nessie/runtime'
import { startRoomHarness, type RoomHarness } from './room-run-harness.js'
import { assertGlobalQueuesQuiet, runDatabaseTest } from './support.js'

type StagePayload = {
  version: number
  triggerMessageAt: string
  runCreatedMs: number
  runClaimedMs: number
  setupDoneMs?: number
  decideClaimedMs?: number
  decidedMs?: number
  attempts: Array<{
    purpose?: string; lane: string; dispatchedMs: number; leasedMs?: number; acceptedMs?: number
    firstFrameMs?: number; resultMs: number
    promptTokensByAdapter?: Record<string, number>
  }>
  deliveredMs: number
}

type Cleanable = { after: (fn: () => Promise<void>) => void }

const finishedCloudRun = async (harness: RoomHarness, t: Cleanable) => {
  const room = await harness.seedRoom(t, ['Owner'])
  const reply = await harness.ask(room, {
    asUserId: room.ownerId, question: 'ahoj, odpověz jednou krátkou větou pls', replyPlacement: 'channel',
    text: 'Ahoj!',
  })
  const events = await harness.prisma.taskEvent.findMany({
    where: { eventType: { in: ['run.timing', 'run.stages'] }, task: { runId: reply.runId } },
    orderBy: { createdAt: 'asc' },
  })
  assert.deepEqual(events.map((event) => event.eventType).sort(), ['run.stages', 'run.timing'])
  const stages = events.find((event) => event.eventType === 'run.stages')!.payload as StagePayload
  const trigger = await harness.prisma.message.findUniqueOrThrow({ where: { id: reply.triggerMessageId! } })
  assert.equal(stages.version, 1)
  assert.equal(stages.triggerMessageAt, trigger.createdAt.toISOString())
  assert.ok(stages.runClaimedMs >= stages.runCreatedMs)
  assert.ok(stages.setupDoneMs !== undefined && stages.setupDoneMs >= stages.runClaimedMs, 'setup ends after the claim')
  const main = stages.attempts.find((attempt) => attempt.purpose === 'main')
  assert.ok(main, 'the answer’s model call is listed')
  assert.equal(main.lane, 'cloud')
  assert.ok(main.dispatchedMs >= stages.setupDoneMs, 'the first call follows setup')
  assert.ok(main.resultMs >= main.dispatchedMs)
  assert.ok(Object.values(main.promptTokensByAdapter ?? {}).reduce((sum, value) => sum + value, 0) > 0,
    'the main call carries its prompt size per adapter')
  assert.ok(stages.deliveredMs >= Math.max(...stages.attempts.map((attempt) => attempt.resultMs)))
}

const timedLocalRun = async (harness: RoomHarness, t: Cleanable) => {
  const { prisma } = harness
  const room = await harness.seedRoom(t, ['Owner'])
  const { createRunStageClock, recordRunTimingEvents } = await import('../../src/run/execute/run-timing.js')
  const message = await prisma.message.create({
    data: { content: 'ahoj', role: 'user', threadId: room.roomThreadId, userId: room.ownerId },
  })
  const at = (ms: number) => new Date(message.createdAt.getTime() + ms)
  const run = await prisma.run.create({
    data: { agentId: room.agentId, threadId: room.roomThreadId, triggerMessageId: message.id,
      decideClaimedAt: at(1000), decidedAt: at(2500), status: 'completed' },
  })
  const task = await prisma.task.create({
    data: { agentId: room.agentId, organizationId: room.organizationId, projectId: room.projectId, runId: run.id,
      title: 'local timing' },
  })
  const attempt = (invocationId: string, created: number, accepted: number | null, terminal: number) => ({
    bindingId: randomUUID(), createdAt: at(created), deadlineAt: at(300_000), hostEpoch: 1, hostId: randomUUID(),
    id: randomUUID(), invocationId, modelDigest: 'a'.repeat(64), organizationId: room.organizationId,
    requestDigest: randomUUID(), runFence: randomUUID(), runId: run.id,
    state: accepted === null ? 'expired' as const : 'completed' as const,
    ...(accepted === null ? {} : { acceptedAt: at(accepted) }), terminalAt: at(terminal),
  })
  const mainId = randomUUID()
  const reviewId = randomUUID()
  await prisma.localInferenceAttempt.createMany({ data: [
    attempt(mainId, 14_000, 14_300, 32_000),
    // The transport stamps when the host took it and when its first frame was relayed.
    { ...attempt(reviewId, 33_500, 34_400, 40_700), leasedAt: at(34_100), firstFrameAt: at(39_600) },
    attempt(randomUUID(), 5000, null, 9000),
  ] })
  t.after(async () => { await prisma.localInferenceAttempt.deleteMany({ where: { runId: run.id } }) })
  const clock = createRunStageClock()
  clock.invocations.push(
    { invocationId: mainId, latencyMs: 0 } as InvocationRecord,
    { invocationId: reviewId, latencyMs: 0, metadata: { utilityPurpose: 'follow_up_review' } } as InvocationRecord,
  )
  await recordRunTimingEvents(prisma, {
    claimedAt: at(3800), clock, finishedAt: at(41_300), outcome: 'completed', toolCount: 0, toolMs: 0,
    triggerMessageAt: message.createdAt,
    context: { run: { ...run, replyPlacement: null }, task, workerModelSnapshot: { lane: 'local' } } as never,
  })
  const events = await prisma.taskEvent.findMany({ where: { taskId: task.id }, orderBy: { createdAt: 'asc' } })
  const timing = events.find((event) => event.eventType === 'run.timing')!.payload as { inferenceMs: number }
  assert.equal(timing.inferenceMs, 17_700 + 6300, 'the host’s accepted→terminal span for each local call')
  const stages = events.find((event) => event.eventType === 'run.stages')!.payload as StagePayload
  assert.equal(stages.decideClaimedMs, 1000)
  assert.equal(stages.decidedMs, 2500)
  assert.deepEqual(stages.attempts.map((entry) => [entry.purpose ?? null, entry.lane, entry.dispatchedMs,
    entry.leasedMs ?? null, entry.acceptedMs ?? null, entry.firstFrameMs ?? null, entry.resultMs]), [
    [null, 'local', 5000, null, null, null, 9000],
    ['main', 'local', 14_000, null, 14_300, null, 32_000],
    ['follow_up_review', 'local', 33_500, 34_100, 34_400, 39_600, 40_700],
  ])
}

// The worker's two timing records, end to end: a real run through the real
// executor writes `run.stages` beside `run.timing`, and a local run's stages
// are read from its own attempt rows and its run's decide stamps. Scripted
// inference; no live model.
runDatabaseTest('run stage timing', async (t) => {
  const harness = await startRoomHarness()
  t.after(harness.close)
  await assertGlobalQueuesQuiet(harness.prisma)
  await t.test('a finished run records where its time went, stage by stage', (st) => finishedCloudRun(harness, st))
  await t.test('a local run is timed from its attempt rows and the decide stamps on its run',
    (st) => timedLocalRun(harness, st))
})
