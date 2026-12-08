import assert from 'node:assert/strict'
import test from 'node:test'
import { reserveRootInference, settleRootInference, rootInferenceInvocationId,
  reserveRootToolCall, settleRootToolCall } from '@nessie/team-admin'
import type { RunExecuteJobPayload } from '@nessie/schemas'
import { initializeRunTechnicalRoot } from './root-technical-admission.js'
import { RunFencedError } from './lifecycle.js'
import { createInvocationFixture, fixtureSql } from './run-invocation.fixture.js'
import type { ExecutionDependencies, RunContext } from './types.js'

const fixture = (runLimits?: { maxTokens: number }) => {
  const root = { id: 'root', createdAt: new Date(), status: 'pending', goalOwnerKind: null,
    goalOwnerId: null, goalBudgetState: null as unknown, goalBudgetRootRunId: null }
  const run = { findUniqueOrThrow: async () => structuredClone(root),
    update: async ({ data }: { data: object }) => Object.assign(root, structuredClone(data)) }
  const invocations = createInvocationFixture(root)
  const tx = { run, runInvocation: invocations.runInvocation,
    $executeRaw: async (...args: unknown[]) => invocations.execute(fixtureSql(args)) ?? 1,
    // Any other raw read here is the takeover's own fenced claim on the run.
    $queryRaw: async (...args: unknown[]) => invocations.query(fixtureSql(args)) ?? [{ id: 'root' }] }
  const prisma = { run, $transaction: async <T>(work: (tx: object) => Promise<T>) => work(tx),
    tokenLedgerEvent: { count: async () => 0 }, toolCall: { count: async () => 0 },
    runCheckpoint: { count: async () => 0 } }
  const context = { run: { id: 'root' }, agent: { runLimits } } as unknown as RunContext
  const payload = { actorContext: { actionContext: {} } } as unknown as RunExecuteJobPayload
  return { root, tx, invocations, context, payload, deps: { prisma } as unknown as ExecutionDependencies }
}

test('fresh ordinary roots capture uncapped accounting rather than rejecting omitted limits', async () => {
  const f = fixture()
  await initializeRunTechnicalRoot(f.deps, f.payload, f.context, 'pending', 'executor')
  const saved = JSON.parse(JSON.stringify(f.root.goalBudgetState)) as { limits: object; reservations: object[] }
  assert.deepEqual(saved.limits, {})
  assert.equal(saved.reservations.length, 1, 'the authoritative zero baseline remains captured')
  assert.equal(f.context.run.goalBudgetRootRunId, 'root')
})

test('explicit partial root limits stay captured and resumed roots never replace them', async () => {
  const f = fixture({ maxTokens: 500000 })
  await initializeRunTechnicalRoot(f.deps, f.payload, f.context, 'pending', 'executor')
  const saved = JSON.parse(JSON.stringify(f.root.goalBudgetState)) as { limits: object }
  assert.deepEqual(saved.limits, { maxTokens: 500000 })
  f.context.agent.runLimits = null
  await initializeRunTechnicalRoot(f.deps, f.payload, f.context, 'running', 'executor')
  assert.deepEqual(JSON.parse(JSON.stringify(f.root.goalBudgetState)), JSON.parse(JSON.stringify(saved)))
})


type Saved = { limits: object; reservations: Array<{ invocationId: string; state: string; tokens: number }> }
const savedBudget = (root: { goalBudgetState: unknown }) => JSON.parse(JSON.stringify(root.goalBudgetState)) as Saved

test('a same-run takeover adopts orphaned liability and the run carries on', async () => {
  const f = fixture({ maxTokens: 500000 })
  await initializeRunTechnicalRoot(f.deps, f.payload, f.context, 'pending', 'executor')
  const invocationId = rootInferenceInvocationId('root', 'first')
  await reserveRootInference(f.deps.prisma, { rootRunId: 'root', invocationId,
    inputTokens: 10, maxOutputTokens: 100, activeMs: 1000 })
  await initializeRunTechnicalRoot(f.deps, f.payload, f.context, 'running', 'executor')
  const orphan = savedBudget(f.root).reservations.find(row => row.invocationId === invocationId)
  assert.deepEqual([orphan?.state, orphan?.tokens], ['unknown', 110], 'the full reservation stays as liability')
  assert.equal(f.invocations.rows.get(invocationId)?.closedReason, 'execution_abandoned')
  const child = { ...f.context, run: { ...f.context.run, id: 'child' } } as unknown as RunContext
  await initializeRunTechnicalRoot(f.deps, f.payload, child, 'pending', 'executor')
  await reserveRootInference(f.deps.prisma, { rootRunId: 'root',
    invocationId: rootInferenceInvocationId('child', 'parallel'), inputTokens: 10, maxOutputTokens: 100,
    activeMs: 1000 })
  await initializeRunTechnicalRoot(f.deps, f.payload, f.context, 'running', 'executor')
  assert.deepEqual(savedBudget(f.root).limits, { maxTokens: 500000 })
})

test('an unknown the live execution observed never stops it, before or after a takeover', async () => {
  const f = fixture()
  await initializeRunTechnicalRoot(f.deps, f.payload, f.context, 'pending', 'executor')
  Object.assign(f.root, { status: 'running', executorToken: 'first' })
  const first = { runId: 'root', executorToken: 'first' }
  const lost = rootInferenceInvocationId('root', 'lost')
  await reserveRootInference(f.deps.prisma, { rootRunId: 'root', invocationId: lost, inputTokens: 10,
    maxOutputTokens: 90, execution: first })
  await settleRootInference(f.deps.prisma, { rootRunId: 'root', invocationId: lost, execution: first,
    status: 'unknown' })
  assert.equal(f.invocations.rows.get(lost)?.closedReason, 'outcome_unknown')
  const next = rootInferenceInvocationId('root', 'next')
  await reserveRootInference(f.deps.prisma, { rootRunId: 'root', invocationId: next, inputTokens: 10,
    maxOutputTokens: 90, execution: first })
  await settleRootInference(f.deps.prisma, { rootRunId: 'root', invocationId: next, execution: first,
    status: 'confirmed', inputTokens: 10, outputTokens: 5, activeMs: 10 })
  await reserveRootToolCall(f.deps.prisma, { rootRunId: 'root', runId: 'root', toolCallId: 'after-unknown',
    activeMs: 1000, execution: first })
  await settleRootToolCall(f.deps.prisma, { rootRunId: 'root', runId: 'root', toolCallId: 'after-unknown',
    status: 'confirmed', activeMs: 5, execution: first })
  // Handed back at its crash checkpoint: the successor resumes and keeps spending.
  Object.assign(f.root, { executorToken: 'second' })
  await initializeRunTechnicalRoot(f.deps, f.payload, f.context, 'running', 'second')
  assert.equal(f.invocations.rows.get(lost)?.closedReason, 'outcome_unknown', 'the observed closure is kept')
  await reserveRootInference(f.deps.prisma, { rootRunId: 'root',
    invocationId: rootInferenceInvocationId('root', 'resumed'), inputTokens: 10,
    execution: { runId: 'root', executorToken: 'second' } })
  const kept = savedBudget(f.root).reservations.find(row => row.invocationId === lost)
  assert.deepEqual([kept?.state, kept?.tokens], ['unknown', 100], 'the full reservation stays as liability')
})

test('legacy anonymous liability is adopted at takeover and keeps its reserved amount', async () => {
  const f = fixture()
  await initializeRunTechnicalRoot(f.deps, f.payload, f.context, 'pending', 'executor')
  await reserveRootInference(f.deps.prisma, { rootRunId: 'root', invocationId: 'legacy-opaque',
    inputTokens: 10, maxOutputTokens: 20 })
  await initializeRunTechnicalRoot(f.deps, f.payload, f.context, 'running', 'executor')
  const legacy = savedBudget(f.root).reservations.find(row => row.invocationId === 'legacy-opaque')
  assert.deepEqual([legacy?.state, legacy?.tokens], ['unknown', 30])
  assert.equal(f.invocations.rows.get('legacy-opaque')?.kind, 'inference')
})

test('an unfinished same-run tool is adopted unknown and never confirmed by the takeover', async () => {
  const f = fixture()
  await initializeRunTechnicalRoot(f.deps, f.payload, f.context, 'pending', 'executor')
  await reserveRootToolCall(f.deps.prisma, { rootRunId: 'root', runId: 'root', toolCallId: 'entered', activeMs: 1000 })
  await initializeRunTechnicalRoot(f.deps, f.payload, f.context, 'running', 'executor')
  assert.equal(savedBudget(f.root).reservations.find(row => row.invocationId === 'tool:root:entered')?.state, 'unknown')
  assert.equal(f.invocations.rows.get('tool:root:entered')?.kind, 'tool')
  const replay = await reserveRootToolCall(f.deps.prisma, { rootRunId: 'root', runId: 'root',
    toolCallId: 'entered', activeMs: 1000 })
  assert.equal(replay.replay, true, 'the same call is a replay, which never dispatches again')
})


test('a superseded admission remains fenced instead of posting a failure notice', async () => {
  const f = fixture()
  await initializeRunTechnicalRoot(f.deps, f.payload, f.context, 'pending', 'executor')
  await reserveRootInference(f.deps.prisma, { rootRunId: 'root',
    invocationId: rootInferenceInvocationId('root', 'old'), inputTokens: 10 })
  f.tx.$queryRaw = async () => []
  await assert.rejects(initializeRunTechnicalRoot(f.deps, f.payload, f.context, 'running', 'executor'), RunFencedError)
  const saved = f.root.goalBudgetState as { reservations: Array<{ state: string }> }
  assert.equal(saved.reservations.at(-1)?.state, 'reserved')
})
