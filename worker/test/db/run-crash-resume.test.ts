import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { assertRunAdmission } from '@nessie/db'
import { QueueRetryAfterError } from '@nessie/runtime'
import type { GoalBudgetState } from '@nessie/team-admin'

import { runDatabaseTest } from './support.js'
import { beforeEach as beforeInferenceTest } from 'node:test'
import { routeInferenceTo } from '../../src/run/inference-transport.fixture.js'

// Provider requests travel on the inference transport; this file stands its
// fake provider in for `globalThis.fetch`.
beforeInferenceTest(routeInferenceTo(() => globalThis.fetch))

// Crash checkpoints and in-place resume, end to end (horizontal scaling, 3.1).
//
// The defect these cover is the whole reason the feature exists: a run whose
// worker dies used to be re-claimed and re-executed FROM THE PROMPT, so every
// tool that had already run ran again and every inference was billed twice.
// Both tests therefore assert two numbers that only a real pipeline produces —
// how many times the mock provider was asked for the run's FIRST turn, and how
// many child agents `spawn_subtask` actually created.
//
// `spawn_subtask` is the probe because its side effect is a row in the world
// (a child Agent, and a queued run for it) rather than bookkeeping about the
// call. It is `safe`, needs no approval, and the child run is never executed
// here — nothing subscribes to the queue — so it cannot pollute the provider
// counts it is being measured against.
//
// Model config must be in place before any worker module loads (`loadConfig()`
// is captured at import time), which is why every worker import below is
// dynamic and the mock server is started first.

process.env['NESSIE_MODEL_PROVIDER'] ??= 'openai'
process.env['NESSIE_MODEL_API_KEY'] ??= 'mock-token'
process.env['OPENAI_API_KEY'] ??= 'mock-token'
process.env['NESSIE_DB_URL'] ??= process.env['DATABASE_URL'] ?? ''
// The drain must not be able to sit through the second inference: with a 1 ms
// grace the loop gives up as soon as the signal fires, whether it is between
// iterations or waiting on the provider.
process.env['NESSIE_RUN_DRAIN_GRACE_MS'] = '1'

const PROBE_TASK = 'crash-resume probe subtask'

const SCENARIO = {
  defaults: { latencyMs: 0, model: 'mock-model' },
  description: 'Turn 0 loads the subtask operation; turn 1 spawns; turn 2 answers slowly.',
  name: 'crash-resume-subtask',
  turns: [
    {
      latencyMs: 0,
      text: 'Loading the subtask operation.',
      toolCalls: [{ arguments: { action: 'load', operationIds: ['spawn_subtask'] },
        toolCallId: 'mock-call-load-subtask-1', toolName: 'tool_catalog' }],
      usage: { inputTokens: 100, outputTokens: 12 },
    },
    {
      latencyMs: 0,
      text: 'Handing the detail off to a sub-agent first.',
      toolCalls: [
        {
          arguments: { role: 'researcher', task: PROBE_TASK },
          toolCallId: 'mock-call-spawn-subtask-1',
          toolName: 'spawn_subtask',
        },
      ],
      usage: { inputTokens: 120, outputTokens: 20 },
    },
    {
      // Receipt delivery is controlled by the fixture's explicit barrier.
      latencyMs: 0,
      text: 'The sub-agent is on it; here is the summary so far.',
      usage: { inputTokens: 180, outputTokens: 16 },
    },
  ],
}

type Harness = Awaited<ReturnType<typeof startHarness>>

const startHarness = async () => {
  const { createMockLlmServer, parseScenario } = await import('@nessie/mock-llm')
  const server = await createMockLlmServer({ scenario: parseScenario(SCENARIO) })
  process.env['NESSIE_MODEL_BASE_URL'] = `${server.url}/v1`

  const harnessModule = await import('../../test-harness/pipeline.js')
  const pipeline = await harnessModule.startMockPipeline({ workers: 0 })
  const runJob = await import('../../src/run/execute.js')
  const crashCheckpoint = await import('../../src/run/execute/crash-checkpoint.js')
  const loopResume = await import('../../src/run/loop-resume.js')
  return { crashCheckpoint, harnessModule, loopResume, pipeline, runJob, server }
}

// One server and one pipeline for the file: the first worker import freezes the
// provider URL, so a second server would never be reached. Counts are compared
// as deltas around each test instead.
let harness: Harness | null = null
const useHarness = async (): Promise<Harness> => {
  harness ??= await startHarness()
  return harness
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

const deferred = () => {
  let resolve!: () => void
  const promise = new Promise<void>(done => { resolve = done })
  return { promise, resolve }
}

/** Hold the actual post-tool response until the fixture permits receipt delivery.
 * A drained worker cannot settle capacity merely because its lease ended. */
const holdPostToolResponse = (harnessed: Harness, loseReceipt = false) => {
  const original = globalThis.fetch
  const entered = deferred()
  const release = deferred()
  let held = false
  globalThis.fetch = async (...args) => {
    const body = typeof args[1]?.body === 'string'
      ? JSON.parse(args[1].body) as { messages?: Array<{ role?: string; tool_call_id?: string }> } : null
    const matches = String(args[0]) === `${harnessed.server.url}/v1/chat/completions`
      && body?.messages?.some(message => message.role === 'tool'
        && message.tool_call_id === 'mock-call-spawn-subtask-1')
    if (!matches || held) return original(...args)
    held = true
    const response = await original(...args)
    entered.resolve()
    await release.promise
    if (loseReceipt) {
      await response.body?.cancel()
      throw new Error('Fixture lost the dispatched provider receipt')
    }
    return response
  }
  return { entered: entered.promise, release: () => release.resolve(), restore: () => { globalThis.fetch = original } }
}

const rootBudget = async (harnessed: Harness, runId: string): Promise<GoalBudgetState> =>
  (await harnessed.pipeline.prisma.run.findUniqueOrThrow({ where: { id: runId },
    select: { goalBudgetState: true } })).goalBudgetState as unknown as GoalBudgetState

const waitForSettlement = async (harnessed: Harness, runId: string,
  expected: 'confirmed' | 'unknown' = 'confirmed'): Promise<GoalBudgetState> => {
  const deadline = Date.now() + 30_000
  let budget = await rootBudget(harnessed, runId)
  while (budget.reservations.some(reservation => reservation.state === 'reserved') && Date.now() < deadline) {
    await sleep(10)
    budget = await rootBudget(harnessed, runId)
  }
  assert.ok(budget.reservations.every(reservation => reservation.state === 'confirmed'
    || reservation.state === expected), 'every entered call retains its observed or unknown liability')
  if (expected === 'unknown') assert.ok(budget.reservations.some(reservation => reservation.state === 'unknown'))
  return budget
}

/** Exercise the real queue control signal before making the old response available. */
const resumeAfterReceipt = async (harnessed: Harness, seeded: Awaited<ReturnType<Harness['harnessModule']['seedRun']>>,
  response: ReturnType<typeof holdPostToolResponse>): Promise<void> => {
  const held = await rootBudget(harnessed, seeded.runId)
  assert.ok(held.reservations.some(reservation => reservation.state === 'reserved'))
  const live = await harnessed.pipeline.prisma.runInvocation.findMany({
    where: { runId: seeded.runId, state: 'reserved' },
  })
  assert(live.length > 0 && live.every(receipt => receipt.executorToken && receipt.reconcileAfter),
    'actual dispatched calls retain an independent owned receipt lease through drain')
  const requests = { ...harnessed.server.stats().turnCounts }
  await assert.rejects(() => harnessed.runJob.executeRunJob(harnessed.pipeline.deps, seeded.payload,
    { attempt: 2, maxAttempts: 4 }), (error: unknown) => error instanceof QueueRetryAfterError)
  assert.deepEqual(harnessed.server.stats().turnCounts, requests, 'held capacity dispatches no new inference')
  assert.deepEqual(await rootBudget(harnessed, seeded.runId), held, 'a lease hand-back releases no liability')
  response.release()
  const settled = await waitForSettlement(harnessed, seeded.runId)
  assert.equal(settled.createdAt, held.createdAt)
  assert.equal(settled.reservations.length, held.reservations.length)
  await harnessed.runJob.executeRunJob(harnessed.pipeline.deps, seeded.payload, { attempt: 3, maxAttempts: 4 })
  const resumed = await rootBudget(harnessed, seeded.runId)
  assert.equal(resumed.createdAt, held.createdAt, 'takeover retains the same allowance')
  assert.deepEqual(resumed.reservations.slice(0, settled.reservations.length), settled.reservations,
    'takeover preserves all earlier usage settlements')
}

const childAgentCount = (harnessed: Harness, parentAgentId: string): Promise<number> =>
  harnessed.pipeline.prisma.agent.count({ where: { parentAgentId } })

const turnRequests = (harnessed: Harness, turn: number): number =>
  harnessed.server.stats().turnCounts[turn] ?? 0

const finish = async (
  harnessed: Harness,
  threadId: string,
  scope: Parameters<Harness['harnessModule']['cleanupScope']>[2],
  runIds: string[],
): Promise<void> => {
  // Scoped to the seed's own thread, which also catches the subtask child's
  // queued run and this suite's own per-test topic — `cleanupScope` only knows
  // the run ids it was handed, and a global `LIKE` would match other suites.
  await harnessed.pipeline.pool.query(
    `DELETE FROM queue_jobs WHERE payload->>'threadId' = $1
     OR (topic = 'run.completion.followup' AND payload->'source'->>'threadId' = $1)`,
    [threadId],
  )
  await harnessed.harnessModule.cleanupScope(
    harnessed.pipeline.prisma,
    harnessed.pipeline.pool,
    scope,
    runIds,
  )
}

runDatabaseTest('a re-claimed run resumes in place: no repeated inference, no repeated tool', async () => {
  const harnessed = await useHarness()
  const { pipeline } = harnessed
  const scope = await harnessed.harnessModule.seedScope(pipeline.prisma, 'crash-resume')
  const seeded = await harnessed.harnessModule.seedRun(
    pipeline.prisma,
    scope,
    'Delegate the detail and summarise.',
  )
  const turnZeroBefore = turnRequests(harnessed, 0)
  const response = holdPostToolResponse(harnessed)

  try {
    await assertRunAdmission(pipeline.prisma, seeded.payload)
    // Execution 1 — the tool has really run and the next provider response
    // is outstanding. A drain may hand back the lease, but not its liability.
    const abort = new AbortController()
    const stopWhenToolRan = response.entered
      .then(() => abort.abort())
    await assert.rejects(
      () => harnessed.runJob.executeRunJob(
        pipeline.deps,
        seeded.payload,
        { attempt: 1, maxAttempts: 3 },
        { signal: abort.signal },
      ),
      (error: unknown) => error instanceof harnessed.loopResume.RunDrainedError,
    )
    await stopWhenToolRan

    assert.equal(await childAgentCount(harnessed, scope.agentId), 1, 'the tool really ran')

    // Now make it a crash rather than a hand-back: a killed process leaves its
    // token on the row and simply stops answering, and the takeover window is
    // what eventually frees the run.
    await pipeline.pool.query(
      `UPDATE runs
       SET status = 'running', executor_token = $2::uuid,
           executor_heartbeat_at = now() - interval '5 minutes'
       WHERE id = $1::uuid`,
      [seeded.runId, randomUUID()],
    )

    // The first takeover waits; after authoritative settlement the retry finishes.
    await resumeAfterReceipt(harnessed, seeded, response)

    const run = await pipeline.prisma.run.findUniqueOrThrow({
      select: { status: true },
      where: { id: seeded.runId },
    })
    assert.equal(run.status, 'completed')

    assert.equal(
      turnRequests(harnessed, 0) - turnZeroBefore,
      1,
      'the run\'s first inference was paid for once, not once per executor',
    )
    assert.equal(
      await childAgentCount(harnessed, scope.agentId),
      1,
      'the sub-agent was spawned once: the resumed batch read the recorded result',
    )
    assert.equal(
      await pipeline.prisma.runCheckpoint.count({ where: { runId: seeded.runId } }),
      0,
      'the completed run sheds its crash checkpoint',
    )
  } finally {
    response.release()
    try { await waitForSettlement(harnessed, seeded.runId) } finally {
      response.restore()
      await finish(harnessed, seeded.threadId, scope, [seeded.runId])
    }
  }
})

runDatabaseTest('a drain nacks with worker_drain and the next execution resumes', async () => {
  const harnessed = await useHarness()
  const { pipeline } = harnessed
  const scope = await harnessed.harnessModule.seedScope(pipeline.prisma, 'crash-drain')
  const seeded = await harnessed.harnessModule.seedRun(
    pipeline.prisma,
    scope,
    'Delegate the detail and summarise.',
  )
  const turnZeroBefore = turnRequests(harnessed, 0)
  const response = holdPostToolResponse(harnessed)

  try {
    await assertRunAdmission(pipeline.prisma, seeded.payload)
    // The real `PgQueueProvider` claim/settle machinery, so the nack is the
    // queue's own — but on a topic of this test's own, never `run.execute`.
    // A subscriber claims the globally oldest job on its topic, so a shared
    // database would hand this suite somebody else's run to settle.
    const topic = `run.execute.crash-drain.${randomUUID()}`
    const { enqueueQueueJob } = await import('@nessie/db')
    await enqueueQueueJob(pipeline.prisma, { payload: seeded.payload, topic })
    const abort = new AbortController()
    const subscription = pipeline.queueProvider.subscribe(
      topic,
      async (job, { signal }) => {
        const { RunExecuteJobPayloadSchema } = await import('@nessie/schemas')
        await harnessed.runJob.executeRunJob(
          pipeline.deps,
          RunExecuteJobPayloadSchema.parse(job.payload),
          { attempt: job.attempt, maxAttempts: job.maxAttempts },
          { signal },
        )
      },
      { pollIntervalMs: 25, signal: abort.signal },
    )
    await response.entered
    abort.abort()
    await subscription.done

    const job = await pipeline.pool.query<{ error_message: string; status: string }>(
      'SELECT error_message, status FROM queue_jobs WHERE topic = $1',
      [topic],
    )
    assert.equal(job.rows[0]?.status, 'pending', 'the job is re-claimable at once')
    assert.equal(
      job.rows[0]?.error_message,
      harnessed.loopResume.WORKER_DRAIN_NACK_REASON,
      'and says why it moved',
    )

    const drained = await pipeline.prisma.run.findUniqueOrThrow({
      select: { executorHeartbeatAt: true, executorToken: true, status: true, firstClaimedAt: true },
      where: { id: seeded.runId },
    })
    assert.equal(drained.status, 'running', 'a drain never fails the run')
    assert.equal(drained.executorToken, null, 'the claim is handed back, not left to expire')
    assert.equal(drained.executorHeartbeatAt, null)

    const state = await harnessed.crashCheckpoint.loadCrashCheckpoint(
      pipeline.prisma,
      seeded.runId,
      pipeline.deps.atRestEncryptionKeyRing,
    )
    assert.notEqual(state, null, 'the checkpoint the successor resumes from is durable')
    assert.ok((state?.iterations ?? 0) >= 1)

    await resumeAfterReceipt(harnessed, seeded, response)

    const resumed = await pipeline.prisma.run.findUniqueOrThrow({
      select: { status: true, firstClaimedAt: true, startedAt: true, createdAt: true },
      where: { id: seeded.runId },
    })
    assert.equal(resumed.status, 'completed')
    assert.ok(drained.firstClaimedAt)
    assert.deepEqual(resumed.firstClaimedAt, drained.firstClaimedAt)
    assert.ok(resumed.startedAt && resumed.startedAt > drained.firstClaimedAt)
    const timing = await pipeline.prisma.taskEvent.findFirstOrThrow({
      where: { task: { runId: seeded.runId }, eventType: 'run.timing' }, select: { payload: true },
    })
    assert.equal((timing.payload as { queueWaitMs: number }).queueWaitMs,
      Math.max(0, drained.firstClaimedAt.getTime() - resumed.createdAt.getTime()))
    const stages = await pipeline.prisma.taskEvent.findFirstOrThrow({
      where: { task: { runId: seeded.runId }, eventType: 'run.stages' }, select: { payload: true },
    })
    const record = stages.payload as { runClaimedMs: number; triggerMessageAt: string }
    assert.equal(record.runClaimedMs, drained.firstClaimedAt.getTime() - Date.parse(record.triggerMessageAt))
    assert.equal('setupDoneMs' in record, false, 'a restart is not time spent preparing the first attempt')
    assert.equal(turnRequests(harnessed, 0) - turnZeroBefore, 1)
    assert.equal(await childAgentCount(harnessed, scope.agentId), 1)
  } finally {
    response.release()
    try { await waitForSettlement(harnessed, seeded.runId) } finally {
      response.restore()
      await finish(harnessed, seeded.threadId, scope, [seeded.runId])
    }
  }
})

runDatabaseTest('a lost post-drain provider receipt keeps its liability and the run resumes in place', async () => {
  const harnessed = await useHarness()
  const scope = await harnessed.harnessModule.seedScope(harnessed.pipeline.prisma, 'crash-unknown')
  const seeded = await harnessed.harnessModule.seedRun(harnessed.pipeline.prisma, scope, 'Delegate the detail.')
  const response = holdPostToolResponse(harnessed, true)
  const firstRequests = turnRequests(harnessed, 0)
  const abort = new AbortController()
  try {
    await assertRunAdmission(harnessed.pipeline.prisma, seeded.payload)
    const drain = response.entered.then(() => abort.abort())
    await assert.rejects(() => harnessed.runJob.executeRunJob(harnessed.pipeline.deps, seeded.payload,
      { attempt: 1, maxAttempts: 4 }, { signal: abort.signal }),
    (error: unknown) => error instanceof harnessed.loopResume.RunDrainedError)
    await drain
    const held = await rootBudget(harnessed, seeded.runId)
    response.release()
    const unknown = await waitForSettlement(harnessed, seeded.runId, 'unknown')
    assert.equal(unknown.createdAt, held.createdAt)
    assert.equal(unknown.reservations.length, held.reservations.length)
    const missing = unknown.reservations.find(reservation => reservation.state === 'unknown')!
    assert.deepEqual({ ...missing, state: 'reserved' },
      held.reservations.find(reservation => reservation.invocationId === missing.invocationId),
      'unconfirmed usage retains the full original reservation')
    const answerRequests = turnRequests(harnessed, 2)
    // The next worker takes the run over by itself and carries on from the checkpoint.
    await harnessed.runJob.executeRunJob(harnessed.pipeline.deps, seeded.payload, { attempt: 2, maxAttempts: 4 })
    const resumed = await harnessed.pipeline.prisma.run.findUniqueOrThrow({ where: { id: seeded.runId } })
    assert.equal(resumed.status, 'completed', 'an interrupted run resumes rather than failing')
    assert.equal(turnRequests(harnessed, 2) - answerRequests, 1, 'only the lost turn is asked again')
    assert.equal(turnRequests(harnessed, 0) - firstRequests, 1, 'earlier turns are not replayed')
    assert.equal(await childAgentCount(harnessed, scope.agentId), 1, 'the completed tool is not executed twice')
    const carried = await rootBudget(harnessed, seeded.runId)
    assert.equal(carried.createdAt, unknown.createdAt)
    assert.deepEqual(carried.reservations.find(row => row.invocationId === missing.invocationId), missing,
      'the lost call keeps its full liability; it is never counted as zero')
    const receipt = await harnessed.pipeline.prisma.runInvocation.findUniqueOrThrow({
      where: { id: missing.invocationId } })
    assert.deepEqual([receipt.state, receipt.closedReason], ['closed_unknown', 'execution_abandoned'])
    assert.ok(carried.reservations.length > unknown.reservations.length,
      'the resumed turn is a new, separately accounted request')
  } finally {
    response.release()
    try { await waitForSettlement(harnessed, seeded.runId, 'unknown') } finally {
      response.restore()
      await finish(harnessed, seeded.threadId, scope, [seeded.runId])
    }
  }
})

runDatabaseTest('harness teardown', async () => {
  if (!harness) return
  await harness.pipeline.stop()
  await harness.server.close()
  harness = null
})
