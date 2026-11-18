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

runDatabaseTest('an expired lease is adopted at takeover: full liability kept, the successor may spend', async t => {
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
  // The worker that owned the call is gone: its liability is adopted, not a reason to fail the run.
  await assertPhysicalRunResumeSettled(h.prisma, { rootRunId: started.runId,
    runId: started.runId, includeAnonymous: true, executorToken: next })
  const adopted = await h.prisma.runInvocation.findUniqueOrThrow({ where: { id: invocationId } })
  assert.deepEqual([adopted.state, adopted.closedReason], ['closed_unknown', 'owner_lease_expired'])
  const before = (await h.prisma.run.findUniqueOrThrow({ where: { id: started.runId } })).goalBudgetState
  assert.equal((before as unknown as ReturnType<typeof initialGoalBudget>).reservations[0]!.state, 'unknown')
  assert.equal((before as unknown as ReturnType<typeof initialGoalBudget>).reservations[0]!.tokens, 100)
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
  const afterForeign = (await h.prisma.run.findUniqueOrThrow({ where: { id: started.runId } })).goalBudgetState
  assert.deepEqual(afterForeign, afterOverage)
  const resumed = rootInferenceInvocationId(started.runId, randomUUID())
  await reserveRootInference(h.prisma, { rootRunId: started.runId, invocationId: resumed, inputTokens: 10,
    maxOutputTokens: 90, activeMs: 1000, execution: { runId: started.runId, executorToken: next } })
  const carried = (await h.prisma.run.findUniqueOrThrow({ where: { id: started.runId } }))
    .goalBudgetState as unknown as ReturnType<typeof initialGoalBudget>
  assert.deepEqual(carried.reservations.map(row => row.state), ['unknown', 'reserved'],
    'the abandoned call stays unknown beside the resumed one')
})

runDatabaseTest('an unknown the live execution observed still stops its next request', async t => {
  const h = await useHarness(), room = await h.seedRoom(t)
  const started = await h.startRun(room, 'Fail closed on an unknown this execution saw.')
  const execution = { runId: started.runId, executorToken: randomUUID() }
  const invocationId = rootInferenceInvocationId(started.runId, randomUUID())
  await h.prisma.run.update({ where: { id: started.runId }, data: {
    status: 'running', executorToken: execution.executorToken,
    goalBudgetRootRunId: started.runId, goalBudgetState: initialGoalBudget(),
  } })
  await reserveRootInference(h.prisma, { rootRunId: started.runId, invocationId, inputTokens: 10,
    maxOutputTokens: 90, activeMs: 1000, execution })
  await settleRootInference(h.prisma, { rootRunId: started.runId, invocationId, execution, status: 'unknown' })
  assert.equal((await h.prisma.runInvocation.findUniqueOrThrow({ where: { id: invocationId } })).closedReason,
    'outcome_unknown')
  await assert.rejects(reserveRootInference(h.prisma, { rootRunId: started.runId,
    invocationId: rootInferenceInvocationId(started.runId, randomUUID()), inputTokens: 10, execution }),
  { code: 'GOAL_USAGE_UNKNOWN' })
  // Handed back with that unknown, the next execution adopts it.
  const next = randomUUID()
  await h.prisma.run.update({ where: { id: started.runId }, data: { executorToken: next } })
  await assertPhysicalRunResumeSettled(h.prisma, { rootRunId: started.runId, runId: started.runId,
    includeAnonymous: true, executorToken: next })
  assert.equal((await h.prisma.runInvocation.findUniqueOrThrow({ where: { id: invocationId } })).closedReason,
    'execution_abandoned')
  await reserveRootInference(h.prisma, { rootRunId: started.runId,
    invocationId: rootInferenceInvocationId(started.runId, randomUUID()), inputTokens: 10,
    execution: { runId: started.runId, executorToken: next } })
})

runDatabaseTest('a paused or stopped run is not resumed by adopting its abandoned call', async t => {
  const h = await useHarness()
  const { claimRunForExecution, withRunExecutorFence } = await import('../../src/run/execute/lifecycle.js')
  for (const control of ['pause', 'stop'] as const) {
    const room = await h.seedRoom(t)
    const started = await h.startRun(room, `The person pressed ${control} while the worker restarted.`)
    const invocationId = rootInferenceInvocationId(started.runId, randomUUID())
    const budget = initialGoalBudget()
    budget.reservations.push({ invocationId, state: 'reserved', tokens: 100, calls: 1, toolCalls: 0, activeMs: 1000 })
    await h.prisma.run.update({ where: { id: started.runId }, data: {
      status: 'running', executorToken: null, executorHeartbeatAt: null,
      goalBudgetRootRunId: started.runId, goalBudgetState: budget,
      ...(control === 'pause' ? { pauseRequestedAt: new Date() } : { cancelRequestedAt: new Date() }),
    } })
    const claim = await withRunExecutorFence(started.runId, () => claimRunForExecution(h.prisma, started.runId))
    if (control === 'stop') {
      assert.deepEqual([claim.claimed, claim.claimed ? null : claim.reason], [false, 'cancel_requested'])
      continue
    }
    assert(claim.claimed)
    await assertPhysicalRunResumeSettled(h.prisma, { rootRunId: started.runId, runId: started.runId,
      includeAnonymous: true, executorToken: claim.token })
    await assert.rejects(reserveRootInference(h.prisma, { rootRunId: started.runId,
      invocationId: rootInferenceInvocationId(started.runId, randomUUID()), inputTokens: 10,
      execution: { runId: started.runId, executorToken: claim.token } }), { code: 'GOAL_NOT_ACTIVE' })
  }
})

runDatabaseTest('a tool the stopped worker entered is answered unknown and never runs twice', async t => {
  const h = await useHarness(), room = await h.seedRoom(t)
  const started = await h.startRun(room, 'Do not repeat the effect the old worker may have made.')
  const { withRunExecutorFence, claimRunForExecution, handBackRunExecution } =
    await import('../../src/run/execute/lifecycle.js')
  const { runRootBudgetedTool, RootToolOutcomeUnknownError } = await import('../../src/run/execute/root-tool-admission.js')
  await h.prisma.run.update({ where: { id: started.runId }, data: {
    goalBudgetRootRunId: started.runId, goalBudgetState: initialGoalBudget(),
  } })
  const entered = deferred(), release = deferred(), handedBack = deferred()
  let calls = 0
  const first = withRunExecutorFence(started.runId, async () => {
    const claim = await claimRunForExecution(h.prisma, started.runId)
    assert(claim.claimed)
    const work = runRootBudgetedTool(h.prisma, { rootRunId: started.runId, runId: started.runId,
      toolCallId: 'sent', toolName: 'send_message' }, async () => {
      calls += 1; entered.resolve(); await release.promise; return 'sent'
    })
    await entered.promise
    await handBackRunExecution(h.prisma, started.runId)
    handedBack.resolve()
    return work
  })
  try {
    await Promise.race([handedBack.promise, first])
    // The old process is gone: nothing renews its lease any more.
    await h.prisma.$executeRaw(Prisma.sql`UPDATE run_invocations SET reconcile_after = now() - interval '1 second'
      WHERE id = ${`tool:${started.runId}:sent`}`)
    await withRunExecutorFence(started.runId, async () => {
      const next = await claimRunForExecution(h.prisma, started.runId)
      assert(next.claimed)
      await assertPhysicalRunResumeSettled(h.prisma, { rootRunId: started.runId,
        runId: started.runId, includeAnonymous: true, executorToken: next.token })
      await assert.rejects(runRootBudgetedTool(h.prisma, { rootRunId: started.runId, runId: started.runId,
        toolCallId: 'sent', toolName: 'send_message' }, async () => { calls += 1; return 'again' }),
      (error: unknown) => error instanceof RootToolOutcomeUnknownError && /send_message/.test(error.message))
      assert.equal(await runRootBudgetedTool(h.prisma, { rootRunId: started.runId, runId: started.runId,
        toolCallId: 'next-step' }, async () => 'carried on'), 'carried on', 'the abandoned call blocks nothing')
    })
    assert.equal(calls, 1)
  } finally { release.resolve(); await first.catch(() => undefined) }
  const budget = (await h.prisma.run.findUniqueOrThrow({ where: { id: started.runId } }))
    .goalBudgetState as unknown as ReturnType<typeof initialGoalBudget>
  assert.equal(budget.reservations.find(row => row.invocationId === `tool:${started.runId}:sent`)?.state, 'unknown',
    'a late result from the stopped worker cannot settle the adopted call')
})

runDatabaseTest('takeover re-reads a concurrent lease renewal before classifying an invocation', async t => {
  const h = await useHarness(), room = await h.seedRoom(t)
  const started = await h.startRun(room, 'Serialize renewal with takeover.')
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
  const next = randomUUID()
  await h.prisma.run.update({ where: { id: started.runId }, data: { executorToken: next } })
  const renewed = deferred(), commit = deferred()
  let ownerPid = 0
  const renewal = h.prisma.$transaction(async tx => {
    const [backend] = await tx.$queryRaw<{ pid: number }[]>`SELECT pg_backend_pid() AS pid`
    ownerPid = backend!.pid
    // Hold a renewal that won the row before takeover, but has not committed yet.
    await tx.$executeRaw(Prisma.sql`UPDATE run_invocations SET reconcile_after = now() + interval '2 minutes'
      WHERE id = ${invocationId}`)
    renewed.resolve()
    await commit.promise
  }, { timeout: 15_000 })
  await renewed.promise
  const takeover = assertPhysicalRunResumeSettled(h.prisma, { rootRunId: started.runId,
    runId: started.runId, includeAnonymous: true, executorToken: next })
  const rejected = assert.rejects(takeover, { code: 'GOAL_CAPACITY_HELD' })
  try {
    const deadline = Date.now() + 10_000
    let blocked = false
    while (!blocked && Date.now() < deadline) {
      const rows = await h.prisma.$queryRaw<{ blocked: boolean }[]>(Prisma.sql`
        SELECT EXISTS (SELECT 1 FROM pg_stat_activity
          WHERE ${ownerPid}::integer = ANY(pg_blocking_pids(pid))
            AND query LIKE '%run_invocations%') AS blocked`)
      blocked = Boolean(rows[0]?.blocked)
      if (!blocked) await new Promise(resolve => setTimeout(resolve, 10))
    }
    assert(blocked, 'takeover must contend with the held renewal before it commits')
  } finally { commit.resolve(); await renewal; await rejected }
  const receipt = await h.prisma.runInvocation.findUniqueOrThrow({ where: { id: invocationId } })
  assert.equal(receipt.state, 'reserved')
  const budget = (await h.prisma.run.findUniqueOrThrow({ where: { id: started.runId } })).goalBudgetState
  assert.equal((budget as unknown as ReturnType<typeof initialGoalBudget>).reservations[0]!.state, 'reserved')
})

runDatabaseTest('actual admitted tool promise keeps its receipt alive after a graceful hand-back', async t => {
  const h = await useHarness(), room = await h.seedRoom(t)
  const started = await h.startRun(room, 'Wait for the entered tool, never replay it.')
  const { withRunExecutorFence, claimRunForExecution, handBackRunExecution, RunFencedError } =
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
    await assert.rejects(runRootBudgetedTool(h.prisma, { rootRunId: started.runId, runId: started.runId,
      toolCallId: 'after-release' }, async () => { calls += 1 }), RunFencedError)
    assert.equal(await h.prisma.runInvocation.count({ where: { id: `tool:${started.runId}:after-release` } }), 0)
    handedBack.resolve()
    return work
  })
  try {
    // Surface setup/admission failures instead of waiting forever on a barrier.
    await Promise.race([handedBack.promise, pending])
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
