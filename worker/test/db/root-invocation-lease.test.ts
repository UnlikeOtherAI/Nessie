import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { Prisma } from '@prisma/client'
import { assertPhysicalRunResumeSettled, initialGoalBudget, reserveRootInference, renewRunInvocationLease,
  rootInferenceInvocationId, settleRootInference, RunInvocationFencedError } from '@nessie/team-admin'
import { startOneOnOneHarness, type OneOnOneHarness } from './one-on-one-run-fixture.js'
import { runDatabaseTest } from './support.js'

let harness: OneOnOneHarness | null = null
const useHarness = async () => { harness ??= await startOneOnOneHarness(); return harness }
const deferred = () => {
  let resolve!: () => void
  const promise = new Promise<void>(done => { resolve = done })
  return { promise, resolve }
}

runDatabaseTest('owned inference reservation and receipt settle atomically across run hand-back', async t => {
  const h = await useHarness(), room = await h.seedRoom(t)
  const started = await h.startRun(room, 'Keep the actual invocation owner.')
  const execution = { runId: started.runId, executorToken: randomUUID() }
  const invocationId = rootInferenceInvocationId(started.runId, randomUUID())
  await h.prisma.run.update({ where: { id: started.runId }, data: {
    status: 'running', executorToken: execution.executorToken,
    goalBudgetRootRunId: started.runId, goalBudgetState: initialGoalBudget(),
  } })
  await reserveRootInference(h.prisma, { rootRunId: started.runId, invocationId, inputTokens: 10,
    maxOutputTokens: 90, activeMs: 1000, execution })
  const first = await h.prisma.runInvocation.findUniqueOrThrow({ where: { id: invocationId } })
  assert.equal(first.executorToken, execution.executorToken)
  assert.equal(first.state, 'reserved')
  assert(first.reconcileAfter)
  await h.prisma.$executeRaw(Prisma.sql`UPDATE run_invocations SET reconcile_after = now() + interval '5 seconds'
    WHERE id = ${invocationId}`)
  assert.equal(await renewRunInvocationLease(h.prisma, { id: invocationId,
    execution: { ...execution, executorToken: randomUUID() } }), false)
  assert.equal(await renewRunInvocationLease(h.prisma, { id: invocationId, execution }), true)
  const refreshed = await h.prisma.runInvocation.findUniqueOrThrow({ where: { id: invocationId } })
  assert(refreshed.reconcileAfter! >= first.reconcileAfter!)
  const next = randomUUID()
  await h.prisma.run.update({ where: { id: started.runId }, data: { executorToken: next } })
  await assert.rejects(assertPhysicalRunResumeSettled(h.prisma, { rootRunId: started.runId,
    runId: started.runId, includeAnonymous: true, executorToken: next }), { code: 'GOAL_CAPACITY_HELD' })
  await settleRootInference(h.prisma, { rootRunId: started.runId, invocationId, execution,
    status: 'confirmed', inputTokens: 10, outputTokens: 20, activeMs: 100 })
  await assertPhysicalRunResumeSettled(h.prisma, { rootRunId: started.runId, runId: started.runId,
    includeAnonymous: true, executorToken: next })
  assert.equal((await h.prisma.runInvocation.findUniqueOrThrow({ where: { id: invocationId } })).state, 'confirmed')
})

runDatabaseTest('expired invocation lease closes unknown; late or foreign epoch cannot release its liability', async t => {
  const h = await useHarness(), room = await h.seedRoom(t)
  const started = await h.startRun(room, 'Retain abandoned dispatch liability.')
  const execution = { runId: started.runId, executorToken: randomUUID() }
  const invocationId = rootInferenceInvocationId(started.runId, randomUUID())
  await h.prisma.run.update({ where: { id: started.runId }, data: {
    status: 'running', executorToken: execution.executorToken,
    goalBudgetRootRunId: started.runId, goalBudgetState: initialGoalBudget(),
  } })
  await reserveRootInference(h.prisma, { rootRunId: started.runId, invocationId, inputTokens: 10,
    maxOutputTokens: 90, activeMs: 1000, execution })
  await h.prisma.$executeRaw(Prisma.sql`UPDATE run_invocations SET reconcile_after = now() - interval '1 second'
    WHERE id = ${invocationId}`)
  assert.equal(await renewRunInvocationLease(h.prisma, { id: invocationId, execution }), false)
  const next = randomUUID()
  await h.prisma.run.update({ where: { id: started.runId }, data: { executorToken: next } })
  await assert.rejects(assertPhysicalRunResumeSettled(h.prisma, { rootRunId: started.runId,
    runId: started.runId, includeAnonymous: true, executorToken: next }), { code: 'GOAL_USAGE_UNKNOWN' })
  const before = (await h.prisma.run.findUniqueOrThrow({ where: { id: started.runId } })).goalBudgetState
  await settleRootInference(h.prisma, { rootRunId: started.runId, invocationId, execution,
    status: 'confirmed', inputTokens: 10, outputTokens: 5, activeMs: 40 })
  assert.deepEqual((await h.prisma.run.findUniqueOrThrow({ where: { id: started.runId } })).goalBudgetState, before)
  const receipt = await h.prisma.runInvocation.findUniqueOrThrow({ where: { id: invocationId } })
  assert.equal(receipt.state, 'closed_unknown')
  assert.equal(receipt.actualTokens, 15n, 'late evidence enriches, never reopens')
  await settleRootInference(h.prisma, { rootRunId: started.runId, invocationId, execution,
    status: 'confirmed', inputTokens: 10, outputTokens: 190, activeMs: 2000 })
  const afterOverage = (await h.prisma.run.findUniqueOrThrow({ where: { id: started.runId } })).goalBudgetState
  const liability = (afterOverage as unknown as ReturnType<typeof initialGoalBudget>).reservations[0]!
  assert.equal(liability.state, 'unknown')
  assert.equal(liability.tokens, 200)
  assert.equal(liability.activeMs, 2000)
  await assert.rejects(settleRootInference(h.prisma, { rootRunId: started.runId, invocationId,
    execution: { ...execution, executorToken: next }, status: 'unused' }), RunInvocationFencedError)
  assert.deepEqual((await h.prisma.run.findUniqueOrThrow({ where: { id: started.runId } })).goalBudgetState, afterOverage)
})

runDatabaseTest('actual admitted tool promise keeps its receipt alive after a graceful hand-back', async t => {
  const h = await useHarness(), room = await h.seedRoom(t)
  const started = await h.startRun(room, 'Wait for the entered tool, never replay it.')
  const { withRunExecutorFence, claimRunForExecution, handBackRunExecution } =
    await import('../../src/run/execute/lifecycle.js')
  const { runRootBudgetedTool } = await import('../../src/run/execute/root-tool-admission.js')
  await h.prisma.run.update({ where: { id: started.runId }, data: {
    goalBudgetRootRunId: started.runId, goalBudgetState: initialGoalBudget(),
  } })
  const entered = deferred(), release = deferred(), handedBack = deferred()
  let calls = 0
  const pending = withRunExecutorFence(started.runId, async () => {
    const claim = await claimRunForExecution(h.prisma, started.runId)
    assert(claim.claimed)
    const work = runRootBudgetedTool(h.prisma, { rootRunId: started.runId, runId: started.runId,
      toolCallId: 'entered' }, async () => { calls += 1; entered.resolve(); await release.promise; return 'done' })
    await entered.promise
    await handBackRunExecution(h.prisma, started.runId)
    handedBack.resolve()
    return work
  })
  try {
    await handedBack.promise
    const next = await withRunExecutorFence(started.runId, () => claimRunForExecution(h.prisma, started.runId))
    assert(next.claimed)
    await assert.rejects(assertPhysicalRunResumeSettled(h.prisma, { rootRunId: started.runId,
      runId: started.runId, includeAnonymous: true, executorToken: next.token }), { code: 'GOAL_CAPACITY_HELD' })
    release.resolve()
    assert.equal(await pending, 'done')
    await assertPhysicalRunResumeSettled(h.prisma, { rootRunId: started.runId,
      runId: started.runId, includeAnonymous: true, executorToken: next.token })
    assert.equal(calls, 1)
    const receipt = await h.prisma.runInvocation.findUniqueOrThrow({
      where: { id: `tool:${started.runId}:entered` },
    })
    assert.equal(receipt.state, 'confirmed')
  } finally { release.resolve(); await pending }
})

runDatabaseTest('harness teardown', async () => { if (harness) await harness.close() })
