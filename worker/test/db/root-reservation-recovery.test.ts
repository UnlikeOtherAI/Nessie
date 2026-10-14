import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { enqueueQueueJob } from '@nessie/db'
import { assertPhysicalRunResumeSettled, initialGoalBudget, rootInferenceInvocationId } from '@nessie/team-admin'
import { RunExecuteJobPayloadSchema } from '@nessie/schemas'
import { startOneOnOneHarness, type OneOnOneHarness } from './one-on-one-run-fixture.js'
import { runDatabaseTest } from './support.js'

let harness: OneOnOneHarness | null = null
const useHarness = async () => { harness ??= await startOneOnOneHarness(); return harness }

runDatabaseTest('takeover reconciles exact confirmed receipts idempotently without releasing a sibling', async t => {
  const h = await useHarness(), room = await h.seedRoom(t)
  const started = await h.startRun(room, 'Recover only the exact receipt.')
  const token = randomUUID(), invocationId = rootInferenceInvocationId(started.runId, randomUUID())
  const siblingId = randomUUID()
  const budget = initialGoalBudget()
  budget.reservations.push({ invocationId, state: 'reserved', tokens: 100, calls: 1, toolCalls: 0, activeMs: 1000 },
    { invocationId: rootInferenceInvocationId(siblingId, randomUUID()), state: 'reserved',
      tokens: 50, calls: 1, toolCalls: 0, activeMs: 1000 })
  await h.prisma.run.update({ where: { id: started.runId }, data: {
    status: 'running', executorToken: token, goalBudgetRootRunId: started.runId, goalBudgetState: budget,
  } })
  await h.prisma.runInvocation.create({ data: {
    id: invocationId, rootRunId: started.runId, runId: started.runId, executorToken: randomUUID(),
    kind: 'inference', state: 'confirmed', settledAt: new Date(),
    actualTokens: 25, actualCalls: 1, actualToolCalls: 0, actualActiveMs: 40,
  } })
  const input = { rootRunId: started.runId, runId: started.runId, includeAnonymous: true, executorToken: token }
  await assertPhysicalRunResumeSettled(h.prisma, input)
  const saved = (await h.prisma.run.findUniqueOrThrow({ where: { id: started.runId } })).goalBudgetState
  await assertPhysicalRunResumeSettled(h.prisma, input)
  assert.deepEqual((await h.prisma.run.findUniqueOrThrow({ where: { id: started.runId } })).goalBudgetState, saved)
  const reservations = (saved as unknown as typeof budget).reservations
  assert.deepEqual(reservations[0], { invocationId, state: 'confirmed', tokens: 25, calls: 1,
    toolCalls: 0, activeMs: 40 })
  assert.deepEqual(reservations[1], budget.reservations[1], 'another physical run keeps its live liability')
})

runDatabaseTest('a superseded epoch cannot reconcile and a current epoch receipt is still active', async t => {
  const h = await useHarness(), room = await h.seedRoom(t)
  const started = await h.startRun(room, 'Do not release active work.')
  const token = randomUUID(), invocationId = rootInferenceInvocationId(started.runId, randomUUID())
  const budget = initialGoalBudget()
  budget.reservations.push({ invocationId, state: 'reserved', tokens: 100, calls: 1, toolCalls: 0, activeMs: 1000 })
  await h.prisma.run.update({ where: { id: started.runId }, data: {
    status: 'running', executorToken: token, goalBudgetRootRunId: started.runId, goalBudgetState: budget,
  } })
  const input = { rootRunId: started.runId, runId: started.runId, includeAnonymous: true, executorToken: randomUUID() }
  await assert.rejects(assertPhysicalRunResumeSettled(h.prisma, input), { code: 'ROOT_EXECUTOR_CHANGED' })
  await h.prisma.runInvocation.create({ data: {
    id: invocationId, rootRunId: started.runId, runId: started.runId, executorToken: token,
    kind: 'inference', state: 'reserved',
  } })
  await assert.rejects(assertPhysicalRunResumeSettled(h.prisma, { ...input, executorToken: token }),
    { code: 'GOAL_CAPACITY_HELD' })
  assert.deepEqual((await h.prisma.run.findUniqueOrThrow({ where: { id: started.runId } })).goalBudgetState, budget)
})

runDatabaseTest('unknown dispatch evidence keeps full liability across repeated recovery', async t => {
  const h = await useHarness(), room = await h.seedRoom(t)
  const started = await h.startRun(room, 'Do not invent unused capacity.')
  const token = randomUUID(), invocationId = rootInferenceInvocationId(started.runId, randomUUID())
  const budget = initialGoalBudget()
  budget.reservations.push({ invocationId, state: 'reserved', tokens: 100, calls: 1, toolCalls: 0, activeMs: 1000 })
  await h.prisma.run.update({ where: { id: started.runId }, data: {
    status: 'running', executorToken: token, goalBudgetRootRunId: started.runId, goalBudgetState: budget,
  } })
  await h.prisma.runInvocation.create({ data: {
    id: invocationId, rootRunId: started.runId, runId: started.runId, executorToken: randomUUID(),
    kind: 'inference', state: 'closed_unknown', settledAt: new Date(), actualTokens: 0, actualCalls: 0,
    actualToolCalls: 0, actualActiveMs: 0,
  } })
  const input = { rootRunId: started.runId, runId: started.runId, includeAnonymous: true, executorToken: token }
  await assert.rejects(assertPhysicalRunResumeSettled(h.prisma, input), { code: 'GOAL_USAGE_UNKNOWN' })
  const saved = (await h.prisma.run.findUniqueOrThrow({ where: { id: started.runId } })).goalBudgetState
  assert.deepEqual((saved as unknown as typeof budget).reservations[0], { ...budget.reservations[0], state: 'unknown' })
  await assert.rejects(assertPhysicalRunResumeSettled(h.prisma, input), { code: 'GOAL_USAGE_UNKNOWN' })
  assert.deepEqual((await h.prisma.run.findUniqueOrThrow({ where: { id: started.runId } })).goalBudgetState, saved)
})

runDatabaseTest('invalid and foreign receipts never release a takeover reservation', async t => {
  const h = await useHarness()
  for (const invalid of ['kind', 'incomplete', 'overage', 'foreign-root', 'foreign-run'] as const) {
    const room = await h.seedRoom(t), started = await h.startRun(room, `Reject ${invalid} evidence.`)
    const foreignRoom = await h.seedRoom(t), foreign = await h.startRun(foreignRoom, 'Another physical execution.')
    const token = randomUUID(), invocationId = rootInferenceInvocationId(started.runId, randomUUID())
    const budget = initialGoalBudget()
    budget.reservations.push({ invocationId, state: 'reserved', tokens: 100, calls: 1, toolCalls: 0, activeMs: 1000 })
    await h.prisma.run.update({ where: { id: started.runId }, data: {
      status: 'running', executorToken: token, goalBudgetRootRunId: started.runId, goalBudgetState: budget,
    } })
    await h.prisma.runInvocation.create({ data: {
      id: invocationId, rootRunId: invalid === 'foreign-root' ? foreign.runId : started.runId,
      runId: invalid === 'foreign-run' ? foreign.runId : started.runId, executorToken: randomUUID(),
      kind: invalid === 'kind' ? 'tool' : 'inference', state: 'confirmed', settledAt: new Date(),
      actualTokens: invalid === 'overage' ? 200 : 25, actualCalls: 1, actualToolCalls: 0,
      actualActiveMs: invalid === 'incomplete' ? null : 40,
    } })
    await assert.rejects(assertPhysicalRunResumeSettled(h.prisma, {
      rootRunId: started.runId, runId: started.runId, includeAnonymous: true, executorToken: token,
    }), { code: 'GOAL_USAGE_UNKNOWN' }, invalid)
    const saved = (await h.prisma.run.findUniqueOrThrow({ where: { id: started.runId } })).goalBudgetState
    assert.deepEqual((saved as unknown as typeof budget).reservations[0], {
      ...budget.reservations[0], state: 'unknown', tokens: invalid === 'overage' ? 200 : 100,
    }, invalid)
  }
})

runDatabaseTest('legacy abandoned inference ends once and lets the next queued run execute without replay', async t => {
  const h = await useHarness(), room = await h.seedRoom(t)
  const abandoned = await h.startRun(room, 'Interrupted before its provider receipt was stored.')
  const nextRoom = await h.seedRoom(t), next = await h.startRun(nextRoom, 'Answer the next person.')
  const invocationId = rootInferenceInvocationId(abandoned.runId, randomUUID())
  const budget = initialGoalBudget()
  budget.reservations.push({ invocationId, state: 'reserved', tokens: 453913, calls: 1,
    toolCalls: 0, activeMs: 0, unboundedActiveMs: true })
  await h.prisma.run.update({ where: { id: abandoned.runId }, data: {
    status: 'running', executorToken: null, executorHeartbeatAt: null,
    goalBudgetRootRunId: abandoned.runId, goalBudgetState: budget,
  } })
  h.script([{ text: 'The next request completed.' }])
  const topic = `test.run-reservation-recovery.${randomUUID()}`
  await enqueueQueueJob(h.prisma, { topic, payload: abandoned.payload, maxAttempts: 1 })
  await enqueueQueueJob(h.prisma, { topic, payload: next.payload })
  const claims: string[] = []
  const subscription = h.pipeline.queueProvider.subscribe(topic, async (job, { signal }) => {
    const payload = RunExecuteJobPayloadSchema.parse(job.payload)
    claims.push(payload.runId)
    await h.executeRunJob(h.pipeline.deps, payload, { attempt: job.attempt, maxAttempts: job.maxAttempts }, { signal })
  }, { concurrency: 1 })
  try {
    await h.pipeline.waitForTerminalRuns([abandoned.runId, next.runId], 90_000)
    for (let attempt = 0; attempt < 100; attempt += 1) {
      const jobs = await h.prisma.queueJob.findMany({ where: { topic } })
      if (jobs.every(job => job.status === 'done' || job.status === 'dead')) break
      await delay(100)
    }
    assert.deepEqual(claims, [abandoned.runId, next.runId], 'no indefinite reservation redelivery')
    const run = await h.prisma.run.findUniqueOrThrow({ where: { id: abandoned.runId } })
    assert.equal(run.status, 'failed')
    assert.equal((run.goalBudgetState as unknown as typeof budget).reservations[0]?.state, 'unknown')
    assert.equal((run.goalBudgetState as unknown as typeof budget).reservations[0]?.tokens, 453913)
    assert.equal(h.requests.length, 1, 'only the following run reaches the provider')
    assert.equal((await h.prisma.run.findUniqueOrThrow({ where: { id: next.runId } })).status, 'completed')
    const jobs = await h.prisma.queueJob.findMany({ where: { topic }, orderBy: { enqueuedAt: 'asc' } })
    assert.deepEqual(jobs.map(job => [job.status, job.attempt, job.maxAttempts]), [['dead', 1, 1], ['done', 1, 3]])
    await h.deliver(next.runId)
  } finally {
    subscription.stop()
    await subscription.done
    await h.prisma.queueJob.deleteMany({ where: { topic } })
  }
})

runDatabaseTest('harness teardown', async () => {
  if (harness) await harness.close()
})
