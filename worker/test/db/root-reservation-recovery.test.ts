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

runDatabaseTest('a predecessor\'s unknown receipt keeps full liability and is adopted once', async t => {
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
  await assertPhysicalRunResumeSettled(h.prisma, input)
  const saved = (await h.prisma.run.findUniqueOrThrow({ where: { id: started.runId } })).goalBudgetState
  assert.deepEqual((saved as unknown as typeof budget).reservations[0], { ...budget.reservations[0], state: 'unknown' })
  const receipt = await h.prisma.runInvocation.findUniqueOrThrow({ where: { id: invocationId } })
  assert.deepEqual([receipt.state, receipt.closedReason, receipt.actualTokens], ['closed_unknown',
    'execution_abandoned', 0n], 'adoption keeps the receipt and its evidence')
  await assertPhysicalRunResumeSettled(h.prisma, input)
  assert.deepEqual((await h.prisma.run.findUniqueOrThrow({ where: { id: started.runId } })).goalBudgetState, saved)
})

runDatabaseTest('a local reservation with no receipt is written closed and adopted at takeover', async t => {
  const h = await useHarness(), room = await h.seedRoom(t)
  const started = await h.startRun(room, 'The computer lost the attempt during a deploy.')
  const token = randomUUID(), invocationId = rootInferenceInvocationId(started.runId, randomUUID())
  const budget = initialGoalBudget()
  budget.reservations.push({ invocationId, state: 'reserved', tokens: 4096, calls: 1, toolCalls: 0, activeMs: 0,
    unboundedTokens: true, unboundedActiveMs: true })
  await h.prisma.run.update({ where: { id: started.runId }, data: {
    status: 'running', executorToken: token, goalBudgetRootRunId: started.runId, goalBudgetState: budget,
  } })
  await assertPhysicalRunResumeSettled(h.prisma, { rootRunId: started.runId, runId: started.runId,
    includeAnonymous: true, executorToken: token })
  const receipt = await h.prisma.runInvocation.findUniqueOrThrow({ where: { id: invocationId } })
  assert.deepEqual([receipt.kind, receipt.state, receipt.closedReason, receipt.executorToken, receipt.reservedTokens],
    ['inference', 'closed_unknown', 'execution_abandoned', null, null], 'unbounded liability stays unbounded')
  const saved = (await h.prisma.run.findUniqueOrThrow({ where: { id: started.runId } })).goalBudgetState
  assert.deepEqual((saved as unknown as typeof budget).reservations[0], { ...budget.reservations[0], state: 'unknown' })
})

runDatabaseTest('invalid and foreign receipts never release a takeover reservation or stop the run', async t => {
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
    // The reservation stays unknown with its full liability; the run carries on.
    await assertPhysicalRunResumeSettled(h.prisma, {
      rootRunId: started.runId, runId: started.runId, includeAnonymous: true, executorToken: token,
    })
    assert.equal((await h.prisma.runInvocation.findUniqueOrThrow({ where: { id: invocationId } })).state,
      'confirmed', `${invalid}: inconsistent evidence is left as it is`)
    const saved = (await h.prisma.run.findUniqueOrThrow({ where: { id: started.runId } })).goalBudgetState
    assert.deepEqual((saved as unknown as typeof budget).reservations[0], {
      ...budget.reservations[0], state: 'unknown', tokens: invalid === 'overage' ? 200 : 100,
    }, invalid)
  }
})

runDatabaseTest('an abandoned legacy inference keeps its liability and the run resumes by itself', async t => {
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
  h.script([{ text: 'The request completed.' }])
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
    assert.deepEqual(claims, [abandoned.runId, next.runId], 'no reservation redelivery and nobody pressed anything')
    const run = await h.prisma.run.findUniqueOrThrow({ where: { id: abandoned.runId } })
    assert.equal(run.status, 'completed')
    const kept = (run.goalBudgetState as unknown as typeof budget).reservations[0]
    assert.deepEqual([kept?.invocationId, kept?.state, kept?.tokens], [invocationId, 'unknown', 453913],
      'the lost call is never counted as zero')
    assert.equal(h.requests.length, 2, 'the resumed run asks again, once; the next run once')
    assert.equal((await h.prisma.run.findUniqueOrThrow({ where: { id: next.runId } })).status, 'completed')
    const jobs = await h.prisma.queueJob.findMany({ where: { topic }, orderBy: { enqueuedAt: 'asc' } })
    assert.deepEqual(jobs.map(job => job.status), ['done', 'done'])
    await h.deliver(abandoned.runId)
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
