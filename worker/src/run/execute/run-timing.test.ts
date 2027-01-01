import assert from 'node:assert/strict'
import test from 'node:test'

import type { PrismaClient } from '@prisma/client'
import type { InvocationRecord } from '@nessie/runtime'
import {
  createRunStageClock,
  readRunTerminalOutcome,
  recordRunTimingEvent,
  recordRunTimingEvents,
  summarizeRunTiming,
} from './run-timing.js'
import type { LocalAttemptTiming } from './run-timing-stages.js'

const invocation = (latencyMs: number, invocationId = `inv-${latencyMs}`): InvocationRecord =>
  ({ invocationId, latencyMs } as unknown as InvocationRecord)

const at = (ms: number) => new Date(Date.UTC(2026, 9, 11, 19, 49, 0) + ms)

test('summarizeRunTiming derives every stage from the supplied timestamps', () => {
  const enqueuedAt = new Date('2026-07-23T10:00:00.000Z')
  const claimedAt = new Date('2026-07-23T10:00:02.500Z')
  const finishedAt = new Date('2026-07-23T10:00:15.000Z')

  const summary = summarizeRunTiming({
    enqueuedAt,
    claimedAt,
    finishedAt,
    invocations: [invocation(1200), invocation(800), invocation(4000)],
    localAttempts: [],
    toolMs: 3300,
    toolCount: 4,
  })

  assert.equal(summary.queueWaitMs, 2500)
  assert.equal(summary.totalMs, 12_500)
  assert.equal(summary.inferenceMs, 6000)
  assert.equal(summary.inferenceCount, 3)
  assert.equal(summary.toolMs, 3300)
  assert.equal(summary.toolCount, 4)
})

test('summarizeRunTiming is sane with no work and never emits negatives', () => {
  const now = new Date('2026-07-23T10:00:00.000Z')
  // finishedAt < claimedAt (clock skew) and claimedAt < enqueuedAt must clamp.
  const summary = summarizeRunTiming({
    enqueuedAt: new Date(now.getTime() + 50),
    claimedAt: now,
    finishedAt: new Date(now.getTime() - 10),
    invocations: [],
    localAttempts: [],
    toolMs: 0,
    toolCount: 0,
  })

  assert.equal(summary.queueWaitMs, 0)
  assert.equal(summary.totalMs, 0)
  assert.equal(summary.inferenceMs, 0)
  assert.equal(summary.inferenceCount, 0)
  assert.equal(summary.toolMs, 0)
  assert.equal(summary.toolCount, 0)
})

test('a local call counts the time its host held it, because its receipt carries no latency', () => {
  const main: LocalAttemptTiming = {
    invocationId: 'local-main', createdAt: at(4000), acceptedAt: at(14_200), terminalAt: at(32_000),
  }
  const review: LocalAttemptTiming = {
    invocationId: 'local-review', createdAt: at(33_000), acceptedAt: at(34_400), terminalAt: at(40_700),
  }
  // A call that expired never returned an invocation, but it still held the host.
  const expired: LocalAttemptTiming = {
    invocationId: 'local-expired', createdAt: at(1000), acceptedAt: at(1500), terminalAt: at(2500),
  }
  const summary = summarizeRunTiming({
    enqueuedAt: at(2600),
    claimedAt: at(3800),
    finishedAt: at(41_600),
    invocations: [invocation(0, 'local-main'), invocation(0, 'local-review')],
    localAttempts: [expired, main, review],
    toolMs: 0,
    toolCount: 0,
  })
  assert.equal(summary.inferenceMs, 17_800 + 6300 + 1000)
  assert.equal(summary.inferenceCount, 2)
})

test('the stage clock stamps each call as the run records it, and never a carried-over one', async () => {
  const clock = createRunStageClock()
  const carried = invocation(500, 'before-crash')
  clock.carryOver([carried])
  const before = Date.now()
  clock.invocations.push(carried, invocation(900, 'first'))
  const recorded = clock.recorded()
  assert.equal(recorded.length, 2)
  assert.equal(recorded[0]?.recordedAt, null, 'an earlier execution’s call has no record instant here')
  const stamp = recorded[1]?.recordedAt?.getTime() ?? 0
  assert.ok(stamp >= before && stamp <= Date.now())
  // The sink is still a plain array to everything that persists it.
  assert.equal(JSON.stringify(clock.invocations), JSON.stringify([carried, invocation(900, 'first')]))
  assert.deepEqual(Object.keys(clock.invocations), ['0', '1'])
  assert.equal(structuredClone(clock.invocations).length, 2)
  assert.equal(clock.setupDoneAt(), null)
  clock.markSetupDone()
  const setupDone = clock.setupDoneAt()
  await new Promise((resolve) => setTimeout(resolve, 5))
  clock.markSetupDone()
  assert.equal(clock.setupDoneAt(), setupDone, 'the first mark is the one that counts')
})

const captureTaskEvents = (): { created: unknown[]; prisma: PrismaClient } => {
  const created: unknown[] = []
  const prisma = {
    taskEvent: {
      create: async (arg: unknown) => {
        created.push(arg)
        return arg
      },
    },
  } as unknown as PrismaClient
  return { created, prisma }
}

test('recordRunTimingEvent writes a run.timing task event on completion', async () => {
  const { created, prisma } = captureTaskEvents()

  await recordRunTimingEvent(prisma, {
    taskId: 'task-1',
    runId: 'run-1',
    outcome: 'completed',
    summary: {
      queueWaitMs: 2500,
      totalMs: 12_500,
      inferenceMs: 6000,
      inferenceCount: 3,
      toolMs: 3300,
      toolCount: 4,
    },
  })

  assert.equal(created.length, 1)
  const data = (created[0] as { data: Record<string, unknown> }).data
  assert.equal(data.eventType, 'run.timing')
  assert.equal(data.taskId, 'task-1')
  const payload = data.payload as Record<string, unknown>
  assert.equal(payload.outcome, 'completed')
  assert.equal(payload.runId, 'run-1')
  assert.equal(payload.queueWaitMs, 2500)
  assert.equal(payload.totalMs, 12_500)
  assert.equal(payload.inferenceMs, 6000)
  assert.equal(payload.inferenceCount, 3)
  assert.equal(payload.toolMs, 3300)
  assert.equal(payload.toolCount, 4)
})

const runContext = (lane: 'local' | 'cloud') => ({
  run: { createdAt: at(2600), id: 'run-local', replyPlacement: null, threadId: 'thread-1' },
  task: { id: 'task-local' },
  workerModelSnapshot: { lane },
}) as never

test('recordRunTimingEvents writes run.timing and run.stages from the run’s own rows', async () => {
  const { created, prisma: events } = captureTaskEvents()
  const attemptReads: unknown[] = []
  const prisma = {
    ...events,
    run: { findUnique: async () => ({ decideClaimedAt: at(1200), decidedAt: at(2500) }) },
    localInferenceAttempt: {
      findMany: async (query: unknown) => {
        attemptReads.push(query)
        return [
          { invocationId: 'local-main', createdAt: at(14_000), acceptedAt: at(15_100), terminalAt: at(32_900) },
        ]
      },
    },
  } as unknown as PrismaClient
  const clock = createRunStageClock()
  clock.invocations.push({ ...invocation(0, 'local-main'), metadata: { generationMs: 17_600 } } as InvocationRecord)
  await recordRunTimingEvents(prisma, {
    claimedAt: at(3800), clock, context: runContext('local'), finishedAt: at(41_300), outcome: 'completed',
    toolCount: 0, toolMs: 0, triggerMessageAt: at(0),
  })
  assert.equal(attemptReads.length, 1)
  const [timing, stages] = created.map((entry) => (entry as { data: { eventType: string; payload: never } }).data)
  assert.equal(timing?.eventType, 'run.timing')
  assert.equal((timing?.payload as { inferenceMs: number }).inferenceMs, 17_800)
  assert.equal(stages?.eventType, 'run.stages')
  assert.deepEqual(stages?.payload, {
    outcome: 'completed', runId: 'run-local', version: 1, triggerMessageAt: at(0).toISOString(),
    decideClaimedMs: 1200, decidedMs: 2500, runCreatedMs: 2600, runClaimedMs: 3800,
    attempts: [{
      purpose: 'main', lane: 'local', dispatchedMs: 14_000, acceptedMs: 15_100, resultMs: 32_900, generationMs: 17_600,
    }],
    deliveredMs: 41_300,
  })
})

test('a cloud run reads no attempt rows and times its calls from their latency', async () => {
  const { created, prisma: events } = captureTaskEvents()
  const attemptReads: unknown[] = []
  const prisma = {
    ...events,
    run: { findUnique: async () => ({ decideClaimedAt: null, decidedAt: null }) },
    localInferenceAttempt: { findMany: async (query: unknown) => { attemptReads.push(query); return [] } },
  } as unknown as PrismaClient
  const clock = createRunStageClock()
  clock.invocations.push(invocation(1500, 'cloud-main'))
  await recordRunTimingEvents(prisma, {
    claimedAt: at(3800), clock, context: runContext('cloud'), finishedAt: at(9000), outcome: 'completed',
    toolCount: 0, toolMs: 0, triggerMessageAt: at(0),
  })
  assert.equal(attemptReads.length, 0)
  const stages = (created[1] as { data: { payload: { attempts: Array<Record<string, unknown>> } } }).data.payload
  assert.equal(stages.attempts.length, 1)
  const [call] = stages.attempts
  assert.equal(call?.lane, 'cloud')
  assert.equal(call?.purpose, 'main')
  assert.equal((call?.resultMs as number) - (call?.dispatchedMs as number), 1500)
})

test('a takeover keeps the first pickup in the queue, wall time and stage measurements', async () => {
  const { created, prisma: events } = captureTaskEvents()
  const prisma = {
    ...events,
    run: { findUnique: async () => ({ firstClaimedAt: at(3100), decideClaimedAt: null, decidedAt: null }) },
  } as unknown as PrismaClient
  const clock = createRunStageClock()
  clock.markSetupDone()
  await recordRunTimingEvents(prisma, {
    claimedAt: at(197_600), resumed: true, clock, context: runContext('cloud'),
    finishedAt: at(270_600), outcome: 'completed', toolCount: 9, toolMs: 1200, triggerMessageAt: at(0),
  })
  const payload = (index: number) => (created[index] as { data: { payload: Record<string, unknown> } }).data.payload
  assert.equal(payload(0).queueWaitMs, 500)
  assert.equal(payload(0).totalMs, 267_500)
  assert.equal(payload(1).runClaimedMs, 3100)
  assert.equal('setupDoneMs' in payload(1), false)
  assert.equal(payload(1).deliveryUnmeasured, true)
})

test('a timing failure is logged and never escapes', async () => {
  const { created, prisma: events } = captureTaskEvents()
  const prisma = {
    ...events,
    run: { findUnique: async () => { throw new Error('database gone') } },
  } as unknown as PrismaClient
  const logged: unknown[] = []
  const original = console.error
  console.error = (...args: unknown[]) => { logged.push(args) }
  try {
    await recordRunTimingEvents(prisma, {
      claimedAt: at(3800), clock: createRunStageClock(), context: runContext('cloud'), finishedAt: at(9000),
      outcome: 'failed', toolCount: 0, toolMs: 0, triggerMessageAt: at(0),
    })
  } finally {
    console.error = original
  }
  assert.equal(created.length, 0)
  assert.equal(logged.length, 1)
})

test('the failure path’s terminal state is read back; a live or unreadable run gives none', async () => {
  const reading = (status: string | Error) => ({
    run: { findUnique: async () => { if (status instanceof Error) throw status; return { status } } },
  }) as unknown as PrismaClient
  assert.equal(await readRunTerminalOutcome(reading('failed'), 'run-1'), 'failed')
  assert.equal(await readRunTerminalOutcome(reading('cancelled'), 'run-1'), 'cancelled')
  assert.equal(await readRunTerminalOutcome(reading('running'), 'run-1'), null)
  const original = console.error
  console.error = () => {}
  try {
    assert.equal(await readRunTerminalOutcome(reading(new Error('down')), 'run-1'), null)
  } finally {
    console.error = original
  }
})
