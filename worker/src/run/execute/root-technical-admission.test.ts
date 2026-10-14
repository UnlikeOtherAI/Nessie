import assert from 'node:assert/strict'
import test from 'node:test'
import { reserveRootInference, settleRootInference, rootInferenceInvocationId, reserveRootToolCall,
  settleRootToolCall } from '@nessie/team-admin'
import type { RunExecuteJobPayload } from '@nessie/schemas'
import { initializeRunTechnicalRoot } from './root-technical-admission.js'
import { RunFencedError } from './lifecycle.js'
import type { ExecutionDependencies, RunContext } from './types.js'

const fixture = (runLimits?: { maxTokens: number }) => {
  const root = { id: 'root', createdAt: new Date(), status: 'pending', goalOwnerKind: null,
    goalOwnerId: null, goalBudgetState: null as unknown, goalBudgetRootRunId: null }
  const run = { findUniqueOrThrow: async () => structuredClone(root),
    update: async ({ data }: { data: object }) => Object.assign(root, structuredClone(data)) }
  const tx = { run, $executeRaw: async () => 1, $queryRaw: async () => [{ id: 'root' }],
    runInvocation: { findMany: async () => [] } }
  const prisma = { run, $transaction: async <T>(work: (tx: object) => Promise<T>) => work(tx),
    tokenLedgerEvent: { count: async () => 0 }, toolCall: { count: async () => 0 },
    runCheckpoint: { count: async () => 0 } }
  const context = { run: { id: 'root' }, agent: { runLimits } } as unknown as RunContext
  const payload = { actorContext: { actionContext: {} } } as unknown as RunExecuteJobPayload
  return { root, tx, context, payload, deps: { prisma } as unknown as ExecutionDependencies }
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


test('a same-run takeover retains orphaned liability without another queue retry', async () => {
  const f = fixture({ maxTokens: 500000 })
  await initializeRunTechnicalRoot(f.deps, f.payload, f.context, 'pending', 'executor')
  const invocationId = rootInferenceInvocationId('root', 'first')
  await reserveRootInference(f.deps.prisma, { rootRunId: 'root', invocationId,
    inputTokens: 10, maxOutputTokens: 100, activeMs: 1000 })
  await assert.rejects(initializeRunTechnicalRoot(f.deps, f.payload, f.context, 'running', 'executor'),
    { code: 'GOAL_USAGE_UNKNOWN' })
  const child = { ...f.context, run: { ...f.context.run, id: 'child' } } as unknown as RunContext
  await initializeRunTechnicalRoot(f.deps, f.payload, child, 'pending', 'executor')
  await assert.rejects(reserveRootInference(f.deps.prisma, { rootRunId: 'root',
    invocationId: rootInferenceInvocationId('child', 'parallel'), inputTokens: 10, maxOutputTokens: 100,
    activeMs: 1000 }),
  { code: 'GOAL_USAGE_UNKNOWN' }, 'unknown liability cannot authorize new spending')
  await settleRootInference(f.deps.prisma, { rootRunId: 'root', invocationId,
    status: 'confirmed', inputTokens: 10, outputTokens: 20, activeMs: 100 })
  await initializeRunTechnicalRoot(f.deps, f.payload, f.context, 'running', 'executor')
  const saved = JSON.parse(JSON.stringify(f.root.goalBudgetState)) as { limits: object }
  assert.deepEqual(saved.limits, { maxTokens: 500000 })
})

test('legacy anonymous liability closes unknown and only its exact receipt can later settle it', async () => {
  const f = fixture()
  await initializeRunTechnicalRoot(f.deps, f.payload, f.context, 'pending', 'executor')
  await reserveRootInference(f.deps.prisma, { rootRunId: 'root', invocationId: 'legacy-opaque', inputTokens: 10 })
  await assert.rejects(initializeRunTechnicalRoot(f.deps, f.payload, f.context, 'running', 'executor'),
    { code: 'GOAL_USAGE_UNKNOWN' })
  await settleRootInference(f.deps.prisma, { rootRunId: 'root', invocationId: 'legacy-opaque',
    status: 'confirmed', inputTokens: 10, outputTokens: 20, activeMs: 100 })
  await initializeRunTechnicalRoot(f.deps, f.payload, f.context, 'running', 'executor')
  const invocationId = rootInferenceInvocationId('root', 'lost')
  await reserveRootInference(f.deps.prisma, { rootRunId: 'root', invocationId, inputTokens: 10 })
  await settleRootInference(f.deps.prisma, { rootRunId: 'root', invocationId, status: 'unknown' })
  await assert.rejects(initializeRunTechnicalRoot(f.deps, f.payload, f.context, 'running', 'executor'),
    { code: 'GOAL_USAGE_UNKNOWN' })
})

test('unfinished same-run tool effects close unknown independently of caps', async () => {
  const f = fixture()
  await initializeRunTechnicalRoot(f.deps, f.payload, f.context, 'pending', 'executor')
  await reserveRootToolCall(f.deps.prisma, { rootRunId: 'root', runId: 'root', toolCallId: 'entered', activeMs: 1000 })
  await assert.rejects(initializeRunTechnicalRoot(f.deps, f.payload, f.context, 'running', 'executor'),
    { code: 'GOAL_USAGE_UNKNOWN' })
  await settleRootToolCall(f.deps.prisma, { rootRunId: 'root', runId: 'root', toolCallId: 'entered',
    status: 'confirmed', activeMs: 10 })
  await initializeRunTechnicalRoot(f.deps, f.payload, f.context, 'running', 'executor')
  await reserveRootToolCall(f.deps.prisma, { rootRunId: 'root', runId: 'root', toolCallId: 'lost', activeMs: 1000 })
  await settleRootToolCall(f.deps.prisma, { rootRunId: 'root', runId: 'root', toolCallId: 'lost', status: 'unknown' })
  await assert.rejects(initializeRunTechnicalRoot(f.deps, f.payload, f.context, 'running', 'executor'),
    { code: 'GOAL_USAGE_UNKNOWN' })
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
