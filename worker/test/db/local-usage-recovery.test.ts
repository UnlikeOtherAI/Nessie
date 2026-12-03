import assert from 'node:assert/strict'
import { enqueueRunExecution } from '@nessie/db'
import { recoverClosedLocalRuns } from '../../src/run/local-inference-run-recovery.js'
import { closedLocalExecutionFixture } from '../../src/run/execute/local-inference-legacy-usage.fixture.js'
import { startOneOnOneHarness, type OneOnOneHarness } from './one-on-one-run-fixture.js'
import { runDatabaseTest } from './support.js'
import { claimRunForExecution, withRunExecutorFence } from '../../src/run/execute/lifecycle.js'
import { runRootBudgetedTool } from '../../src/run/execute/root-tool-admission.js'

let harness: OneOnOneHarness | null = null
const useHarness = async () => { harness ??= await startOneOnOneHarness(); return harness }

const seedFailedExecution = async (t: Parameters<OneOnOneHarness['seedRoom']>[0]) => {
  const h = await useHarness(), room = await h.seedRoom(t)
  const started = await h.startRun(room, 'Keep the original private instructions and recover the saved responses.')
  const evidence = closedLocalExecutionFixture({ runId: started.runId })
  t.after(() => h.prisma.localInferenceAttempt.deleteMany({ where: { runId: started.runId } }).then(() => undefined))
  await h.prisma.run.update({ where: { id: started.runId }, data: {
    status: 'failed', createdAt: evidence.createdAt, finishedAt: new Date(),
    goalBudgetRootRunId: started.runId, goalBudgetState: evidence.budget,
    localInferenceBindingId: evidence.bindingId, localInferenceHostId: evidence.hostId,
    localInferenceModelDigest: evidence.modelDigest, contextView: { retained: 'original working view' },
  } })
  const retainedJob = await h.prisma.$transaction(async tx => {
    const idempotencyKey = `original-local-fixture:${started.runId}`
    await enqueueRunExecution(tx, started.payload, idempotencyKey)
    return tx.queueJob.update({ where: { idempotencyKey }, data: { status: 'done', attempt: 3 } })
  })
  await h.prisma.message.create({ data: { threadId: room.threadId, agentId: room.agentId,
    role: 'assistant', content: 'root_usage_unknown', metadata: { postedByRunId: started.runId,
      agentFailureNotice: { key: 'root_usage_unknown' } } } })
  for (const attempt of evidence.attempts) await h.prisma.localInferenceAttempt.create({ data: {
    id: attempt.id, invocationId: attempt.invocationId, runId: started.runId, organizationId: room.organizationId,
    hostId: evidence.hostId, bindingId: evidence.bindingId, modelDigest: evidence.modelDigest,
    runFence: attempt.runFence, hostEpoch: 1, requestDigest: 'c'.repeat(64), state: 'completed',
    deadlineAt: new Date('2026-11-10T20:00:00Z'), acceptedAt: attempt.acceptedAt,
    terminalAt: attempt.terminalAt, encryptedRequest: attempt.encryptedRequest,
    encryptedResult: attempt.encryptedResult, resultDigest: attempt.resultDigest,
  } })
  for (const receipt of evidence.invocations) await h.prisma.runInvocation.create({ data: {
    id: receipt.id, runId: started.runId, rootRunId: started.runId, executorToken: receipt.executorToken,
    kind: receipt.kind, state: receipt.state, closedReason: receipt.closedReason,
    orchestration: receipt.orchestration ?? false,
    settledAt: new Date(), reservedCalls: receipt.kind === 'inference' ? 1 : 0,
    reservedToolCalls: receipt.kind === 'tool' ? 1 : 0,
  } })
  await h.prisma.tokenLedgerEvent.create({ data: { ...evidence.ledger[0]!, runId: started.runId,
    agentId: room.agentId, organizationId: room.organizationId, actorId: room.people[0]!, actorType: 'user',
    requestId: 'local-usage-recovery-fixture', occurredAt: new Date(), operationType: 'chat' } })
  return { h, room, started, evidence, retainedJob }
}

runDatabaseTest('overlapping progress sweeps reconcile once and requeue the same original run and authority', async t => {
  const { h, started, evidence, retainedJob } = await seedFailedExecution(t)
  let arrivals = 0, release: () => void = () => undefined
  const both = new Promise<void>(resolve => { release = resolve })
  const overlapping = h.prisma.$extends({ query: { run: { async findUniqueOrThrow({ args, query }) {
    if (args.where.id === started.runId && arrivals < 2) {
      arrivals++
      if (arrivals === 2) release()
      await both
    }
    return query(args)
  } } } }) as unknown as typeof h.prisma
  await Promise.all([recoverClosedLocalRuns(overlapping, evidence.keyRing),
    recoverClosedLocalRuns(overlapping, evidence.keyRing)])
  assert.equal(arrivals, 2, 'both sweep executions overlap before claiming the thread')
  const run = await h.prisma.run.findUniqueOrThrow({ where: { id: started.runId } })
  assert.equal(run.status, 'running')
  assert.equal(run.goalBudgetRootRunId, started.runId)
  assert.deepEqual(run.contextView, { retained: 'original working view' })
  const jobs = await h.prisma.queueJob.findMany({ where: { runId: started.runId } })
  assert.equal(jobs.length, 2)
  assert.equal(jobs.find(row => row.idempotencyKey?.startsWith('original-'))?.status, 'done')
  const recovery = jobs.find(row => row.idempotencyKey?.startsWith('run-local-receipt-recovery:'))!
  assert.deepEqual(recovery.payload, retainedJob.payload)
  assert.equal((await h.prisma.runInvocation.findMany({ where: { runId: started.runId,
    id: { in: evidence.invocations.map(receipt => receipt.id) }, state: 'confirmed' } })).length, 3)
  assert.equal(await h.prisma.taskEvent.count({ where: { taskId: started.taskId,
    eventType: 'run.local_usage_reconciled' } }), 1)
  await recoverClosedLocalRuns(h.prisma, evidence.keyRing)
  assert.equal(await h.prisma.queueJob.count({ where: { runId: started.runId } }), 2)
  await withRunExecutorFence(started.runId, async () => {
    const claimed = await claimRunForExecution(h.prisma, started.runId)
    assert.ok(claimed.claimed)
    let resumed = 0
    assert.equal(await runRootBudgetedTool(h.prisma, { rootRunId: started.runId, runId: started.runId,
      toolCallId: 'helper', orchestration: true }, async () => { resumed++; return 'saved worker outcome' }),
    'saved worker outcome')
    assert.equal(resumed, 1)
    let effectRepeated = false
    await assert.rejects(runRootBudgetedTool(h.prisma, { rootRunId: started.runId, runId: started.runId,
      toolCallId: 'helper', orchestration: false }, async () => { effectRepeated = true }), /NOT known whether it took effect/)
    assert.equal(effectRepeated, false)
  })
})

runDatabaseTest('missing responses, a human Stop and newer work preserve the failed run without replay', async t => {
  for (const reason of ['missing', 'stop', 'newer'] as const) {
    const { h, room, started, evidence } = await seedFailedExecution(t)
    if (reason === 'missing') await h.prisma.localInferenceAttempt.update({ where: { id: evidence.attempts[1]!.id },
      data: { state: 'accepted', encryptedResult: null } })
    if (reason === 'stop') await h.prisma.run.update({ where: { id: started.runId }, data: { cancelRequestedAt: new Date() } })
    if (reason === 'newer') await h.startRun(room, 'The person has moved to another request.')
    await recoverClosedLocalRuns(h.prisma, evidence.keyRing)
    const run = await h.prisma.run.findUniqueOrThrow({ where: { id: started.runId } })
    assert.equal(run.status, 'failed', reason)
    assert.deepEqual(run.goalBudgetState, evidence.budget, reason)
    assert.equal(await h.prisma.queueJob.count({ where: { runId: started.runId } }), 1, reason)
  }
})

runDatabaseTest('local usage recovery harness teardown', async () => { if (harness) await harness.close() })
