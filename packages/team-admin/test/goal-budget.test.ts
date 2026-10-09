import assert from 'node:assert/strict'
import test from 'node:test'
import { z } from 'zod'
import { randomUUID } from 'node:crypto'
import type { Prisma, PrismaClient } from '@prisma/client'
import { GoalLimitsSchema, type GoalMetadata } from '@nessie/schemas'
import { admitInitialGoalBudget, initialGoalBudget, initializeRootBudget, reserveGoalInference, settleGoalInference,
  resumeOrdinaryRootPause, reserveRootInference, reserveRootToolCall, settleRootToolCall,
  reserveGoalToolCall, settleRootInference, type GoalBudgetState, type RootInferenceDenial } from '../src/goal-budget.js'
import { admitGoalResume } from '../src/goal-resume.js'

const fixture = () => {
  const rootId = randomUUID(), ownerId = randomUUID()
  const metadata: GoalMetadata = { revisions: [{ revision: 1, spec: { schemaVersion: 1, objective: 'Answer',
    criteria: [{ id: 'answer', requirement: 'Answer', required: true }] }, bytes: 'Answer', sha256: 'a'.repeat(64),
    authorizedByUserId: randomUUID(), admittedAt: new Date().toISOString(), sourceLineage: {
      sourceMessageId: randomUUID(), sourceRunId: rootId, basis: [], privateSources: [],
    } }], cursor: 0, noProgressTurns: 0, suspension: null, pausedAt: null, settledRunIds: [],
      evidence: [], budgetRootRunId: rootId }
  const root = { inferenceAllowanceDenial: null as RootInferenceDenial | null, id: rootId,
    goalBudgetRootRunId: rootId, goalOwnerKind: 'outcome_job', goalOwnerId: ownerId,
    goalBudgetState: initialGoalBudget({ maxTokens: 100, maxCalls: 4, maxToolCalls: 2, maxActiveMs: 10000,
      maxWallMs: 100000 }) }
  const owner = { id: ownerId, status: 'working', goalMetadata: metadata }
  let tail = Promise.resolve()
  const tx = { $executeRaw: async () => 1,
    run: { findUniqueOrThrow: async () => structuredClone(root),
      update: async ({ data }: { data: { goalBudgetState?: GoalBudgetState;
        inferenceAllowanceDenial?: RootInferenceDenial } }) => { Object.assign(root, structuredClone(data)) } },
    outcomeJob: { findUniqueOrThrow: async () => structuredClone(owner),
      update: async ({ data }: { data: { goalMetadata: GoalMetadata } }) => {
        owner.goalMetadata = structuredClone(data.goalMetadata)
      } } }
  const prisma = { run: tx.run, $transaction: async <T>(fn: (client: unknown) => Promise<T>) => {
    const before = tail; let release!: () => void
    tail = new Promise<void>((resolve) => { release = resolve }); await before
    try { return await fn(tx) } finally { release() }
  } } as unknown as PrismaClient
  const reserve = (id = randomUUID(), tokens = 60) => reserveGoalInference(prisma, {
    rootRunId: rootId, invocationId: id, inputTokens: 10, maxOutputTokens: tokens - 10, activeMs: 1000,
  })
  return { prisma, root, rootId, owner, reserve, tx }
}
test('concurrent callers include outstanding root reservations even with no delegation row', async () => {
  const f = fixture()
  const results = await Promise.allSettled([f.reserve(), f.reserve()])
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 2)
  assert.equal(f.root.goalBudgetState.reservations.reduce((sum, r) => sum + r.tokens, 0), 100)
  await assert.rejects(f.reserve(), { code: 'GOAL_CAPACITY_HELD' })
  assert.equal(f.owner.goalMetadata.suspension, null)
  for (const r of f.root.goalBudgetState.reservations) await settleGoalInference(f.prisma, {
    rootRunId: f.rootId, invocationId: r.invocationId, status: 'confirmed', inputTokens: 10,
    outputTokens: r.tokens - 10, activeMs: 100 })
  await assert.rejects(f.reserve(), { code: 'GOAL_BUDGET_EXHAUSTED' })
})
test('missing authoritative usage retains liability and blocks new inference', async () => {
  const f = fixture(), invocationId = randomUUID()
  await f.reserve(invocationId)
  await settleGoalInference(f.prisma, { rootRunId: f.rootId, invocationId, status: 'confirmed' })
  assert.equal(f.root.goalBudgetState.reservations[0]!.state, 'unknown')
  assert.equal(f.root.goalBudgetState.reservations[0]!.tokens, 60)
  await assert.rejects(f.reserve(), { code: 'GOAL_USAGE_UNKNOWN' })
})

test('Goal helper return reports actual unknown root usage with the existing typed failure', async () => {
  const f = fixture(), invocationId = randomUUID()
  await f.reserve(invocationId)
  await settleGoalInference(f.prisma, { rootRunId: f.rootId, invocationId, status: 'unknown' })
  const binding = { goalOwnerKind: 'outcome_job', goalOwnerId: f.owner.id,
    goalRevision: 1, goalBudgetRootRunId: f.rootId }
  await assert.rejects(admitGoalResume(f.tx as unknown as Prisma.TransactionClient, binding),
    { code: 'GOAL_USAGE_UNKNOWN' })
  f.owner.goalMetadata.suspension = { reason: 'user_pause', detail: 'Paused by owner' }
  await assert.rejects(admitGoalResume(f.tx as unknown as Prisma.TransactionClient, binding),
    { code: 'GOAL_NOT_ACTIVE' }, 'a user pause is not relabelled as unknown usage')
})
test('observed overage retains larger liability; cancellation releases only confirmed unused work', async () => {
  const f = fixture(), invocationId = randomUUID()
  await f.reserve(invocationId)
  await settleGoalInference(f.prisma, { rootRunId: f.rootId, invocationId, status: 'confirmed',
    inputTokens: 20, outputTokens: 80, activeMs: 100 })
  assert.equal(f.root.goalBudgetState.reservations[0]!.tokens, 100)
  assert.equal(f.root.goalBudgetState.reservations[0]!.state, 'unknown')
  await settleGoalInference(f.prisma, { rootRunId: f.rootId, invocationId, status: 'confirmed',
    inputTokens: 20, outputTokens: 80, activeMs: 100 })
  assert.equal(f.root.goalBudgetState.reservations.length, 1)
})
test('stop and pause forbid new paid admissions; confirmed settlement remains idempotent', async () => {
  const f = fixture(), invocationId = randomUUID()
  await f.reserve(invocationId)
  f.owner.status = 'stopped'
  await assert.rejects(f.reserve(), { code: 'GOAL_NOT_ACTIVE' })
  await settleGoalInference(f.prisma, { rootRunId: f.rootId, invocationId, status: 'confirmed',
    inputTokens: 10, outputTokens: 5, activeMs: 100 })
  await settleGoalInference(f.prisma, { rootRunId: f.rootId, invocationId, status: 'unused' })
  assert.equal(f.root.goalBudgetState.reservations[0]!.tokens, 15)
  assert.equal(f.root.goalBudgetState.reservations[0]!.state, 'confirmed')
})
test('negative components cannot cancel each other; tool dispatch counts idempotently at the same root', async () => {
  const f = fixture()
  await assert.rejects(reserveGoalInference(f.prisma, { rootRunId: f.rootId,
    invocationId: randomUUID(), inputTokens: -10, maxOutputTokens: 20, activeMs: 1000 }))
  const runId = randomUUID(), toolCallId = randomUUID()
  await reserveGoalToolCall(f.prisma, { rootRunId: f.rootId, runId, toolCallId })
  await reserveGoalToolCall(f.prisma, { rootRunId: f.rootId, runId, toolCallId })
  await settleRootToolCall(f.prisma, { rootRunId: f.rootId, runId, toolCallId, status: 'confirmed', activeMs: 1 })
  const second = randomUUID()
  await reserveGoalToolCall(f.prisma, { rootRunId: f.rootId, runId, toolCallId: second })
  await settleRootToolCall(f.prisma, { rootRunId: f.rootId, runId, toolCallId: second,
    status: 'confirmed', activeMs: 1 })
  await assert.rejects(reserveGoalToolCall(f.prisma, { rootRunId: f.rootId, runId,
    toolCallId: randomUUID() }), { code: 'GOAL_TOOL_LIMIT' })
  assert.equal(f.root.goalBudgetState.reservations.length, 2)
})

test('negative settlement components cannot cancel each other into plausible usage', async () => {
  const f = fixture(), invocationId = randomUUID()
  await f.reserve(invocationId)
  await assert.rejects(settleGoalInference(f.prisma, { rootRunId: f.rootId, invocationId,
    status: 'confirmed', inputTokens: -10, outputTokens: 20, activeMs: 500 }))
  assert.equal(f.root.goalBudgetState.reservations[0]?.state, 'reserved')
})
test('child inference is reduced to root remainder while retaining completion tokens calls and time', async () => {
  const f = fixture()
  const reservation = await reserveGoalInference(f.prisma, { rootRunId: f.rootId, invocationId: randomUUID(),
    inputTokens: 10, maxOutputTokens: 85, activeMs: 10000, child: true })
  assert.equal(reservation.maxOutputTokens, 80)
  assert.equal(reservation.maxActiveMs, 9000)
  assert.equal(f.root.goalBudgetState.reservations[0]?.tokens, 90)
})

test('ordinary roots share atomic reservation without a Goal owner and cannot reset initial limits', async () => {
  const f = fixture()
  Object.assign(f.root, { goalOwnerKind: null, goalOwnerId: null, goalBudgetState: null,
    createdAt: new Date(), status: 'running' })
  const initialLimits = { maxTokens: 100, maxCalls: 4, maxToolCalls: 2, maxActiveMs: 10000, maxWallMs: 100000 }
  await assert.rejects(reserveRootInference(f.prisma, { rootRunId: f.rootId, invocationId: randomUUID(),
    inputTokens: 10, maxOutputTokens: 20, initialLimits }), { code: 'ROOT_ALLOWANCE_MISSING' })
  const first = await reserveRootInference(f.prisma, { rootRunId: f.rootId, invocationId: randomUUID(),
    inputTokens: 10, maxOutputTokens: 80, activeMs: 1000, child: true, initialLimits,
    initialUsage: { tokens: 30, calls: 1, toolCalls: 0, activeMs: 500 } })
  assert.equal(first.maxOutputTokens, 50)
  const next = await reserveRootInference(f.prisma, { rootRunId: f.rootId, invocationId: randomUUID(),
    inputTokens: 1, maxOutputTokens: 500, activeMs: 1, initialLimits: { ...initialLimits, maxTokens: 1000 },
    initialUsage: { tokens: 0, calls: 0, toolCalls: 0, activeMs: 0 } })
  assert.equal(next.maxOutputTokens, 9)
  assert.equal(f.root.goalBudgetState.limits.maxTokens, 100)
  Object.assign(f.root, { cancelRequestedAt: new Date() })
  await assert.rejects(reserveRootToolCall(f.prisma, { rootRunId: f.rootId,
    runId: randomUUID(), toolCallId: randomUUID() }), { code: 'GOAL_NOT_ACTIVE' })
})

test('explicit first Goal admission retains ordinary root unknown liabilities', () => {
  const prior = initialGoalBudget()
  prior.reservations.push({ invocationId: 'pending-provider', state: 'unknown',
    tokens: 100, calls: 1, toolCalls: 0, activeMs: 1000 })
  const goal = admitInitialGoalBudget(prior)
  assert.deepEqual(goal.reservations, prior.reservations)
})

test('child capacity denial preserves the final parent inference', async () => {
  const f = fixture()
  const first = randomUUID()
  await f.reserve(first, 90)
  await assert.rejects(reserveGoalInference(f.prisma, { rootRunId: f.rootId, invocationId: randomUUID(),
    inputTokens: 1, maxOutputTokens: 9, activeMs: 1, child: true }), { code: 'GOAL_CAPACITY_HELD' })
  await settleGoalInference(f.prisma, { rootRunId: f.rootId, invocationId: first, status: 'confirmed',
    inputTokens: 10, outputTokens: 80, activeMs: 100 })
  await assert.rejects(reserveGoalInference(f.prisma, { rootRunId: f.rootId, invocationId: randomUUID(),
    inputTokens: 1, maxOutputTokens: 9, activeMs: 1, child: true }), { code: 'GOAL_CHILD_CAPACITY' })
  assert.equal(f.owner.goalMetadata.suspension, null)
  const final = await reserveGoalInference(f.prisma, { rootRunId: f.rootId, invocationId: randomUUID(),
    inputTokens: 1, maxOutputTokens: 9, activeMs: 1 })
  assert.equal(final.maxOutputTokens, 9)
})

test('three sibling child admissions wait only for temporary holds, then preserve true unknown usage', async () => {
  const f = fixture()
  f.root.goalBudgetState.limits.maxToolCalls = 10
  const runId = randomUUID()
  for (const toolCallId of ['delegate-a', 'delegate-b', 'delegate-c']) {
    await reserveRootToolCall(f.prisma, { rootRunId: f.rootId, runId, toolCallId, orchestration: true })
  }
  const first = randomUUID(), second = randomUUID(), third = randomUUID()
  await reserveRootInference(f.prisma, { rootRunId: f.rootId, invocationId: first,
    inputTokens: 20, maxOutputTokens: 50, activeMs: 1000, child: true })
  await assert.rejects(reserveRootInference(f.prisma, { rootRunId: f.rootId, invocationId: second,
    inputTokens: 20, maxOutputTokens: 50, activeMs: 1000, child: true }), { code: 'GOAL_CAPACITY_HELD' })
  await settleRootInference(f.prisma, { rootRunId: f.rootId, invocationId: first,
    status: 'confirmed', inputTokens: 20, outputTokens: 5, activeMs: 200 })
  await reserveRootInference(f.prisma, { rootRunId: f.rootId, invocationId: second,
    inputTokens: 20, maxOutputTokens: 50, activeMs: 1000, child: true })
  await assert.rejects(reserveRootInference(f.prisma, { rootRunId: f.rootId, invocationId: third,
    inputTokens: 20, maxOutputTokens: 50, activeMs: 1000, child: true }), { code: 'GOAL_CAPACITY_HELD' })
  await settleRootInference(f.prisma, { rootRunId: f.rootId, invocationId: second,
    status: 'confirmed', inputTokens: 20, outputTokens: 5, activeMs: 200 })
  await reserveRootInference(f.prisma, { rootRunId: f.rootId, invocationId: third,
    inputTokens: 20, maxOutputTokens: 50, activeMs: 1000, child: true })
  await settleRootInference(f.prisma, { rootRunId: f.rootId, invocationId: third, status: 'unknown' })
  await assert.rejects(reserveRootInference(f.prisma, { rootRunId: f.rootId, invocationId: randomUUID(),
    inputTokens: 1, maxOutputTokens: 1, activeMs: 1, child: true }), { code: 'GOAL_USAGE_UNKNOWN' })
  assert.equal(f.root.goalBudgetState.reservations.filter(row => row.state === 'unknown').length, 1)
})

test('eager initialization captures proven baseline once without dummy inference spend', async () => {
  const f = fixture()
  Object.assign(f.root, { goalOwnerKind: null, goalOwnerId: null, goalBudgetState: null,
    createdAt: new Date(), status: 'pending', goalBudgetRootRunId: null })
  await initializeRootBudget(f.prisma, { rootRunId: f.rootId, initialLimits: {
    maxTokens: 100, maxCalls: 4, maxToolCalls: 2, maxActiveMs: 10000, maxWallMs: 100000 },
    initialUsage: { tokens: 0, calls: 0, toolCalls: 0, activeMs: 0 } })
  assert.equal(f.root.goalBudgetRootRunId, f.rootId)
  assert.equal(f.root.goalBudgetState.reservations.length, 1)
  assert.equal(f.root.goalBudgetState.reservations[0]?.calls, 0)
  assert.equal(f.root.goalBudgetState.reservations[0]?.invocationId, 'prior-root-usage')
})

test('explicit goal admission refuses unknown historical baseline', () => {
  assert.throws(() => admitInitialGoalBudget(null), { code: 'ROOT_ALLOWANCE_MISSING' })
})

test('parallel tools share active time, settle during pause, and preserve receipt replay', async () => {
  const f = fixture(), runId = randomUUID(), first = randomUUID(), second = randomUUID()
  f.root.goalBudgetState.limits.maxToolCalls = 10
  const a = await reserveRootToolCall(f.prisma, { rootRunId: f.rootId, runId, toolCallId: first, activeMs: 6000 })
  const b = await reserveRootToolCall(f.prisma, { rootRunId: f.rootId, runId, toolCallId: second, activeMs: 6000 })
  assert.deepEqual([a.maxActiveMs, b.maxActiveMs], [6000, 4000])
  await assert.rejects(reserveRootToolCall(f.prisma, { rootRunId: f.rootId, runId,
    toolCallId: randomUUID() }), { code: 'GOAL_CAPACITY_HELD' })
  assert.equal(f.owner.goalMetadata.suspension, null)
  f.owner.status = 'stopped'
  await assert.rejects(reserveRootToolCall(f.prisma, { rootRunId: f.rootId, runId,
    toolCallId: first }), { code: 'GOAL_NOT_ACTIVE' })
  for (const [toolCallId, activeMs] of [[first, 1000], [second, 2000]] as const) {
    await settleRootToolCall(f.prisma, { rootRunId: f.rootId, runId, toolCallId, status: 'confirmed', activeMs })
  }
  f.owner.status = 'working'
  const replay = await reserveRootToolCall(f.prisma, { rootRunId: f.rootId, runId, toolCallId: first })
  assert.equal(replay.replay, true)
  assert.equal(replay.maxActiveMs, 0)
  const third = randomUUID()
  const remaining = await reserveRootToolCall(f.prisma, { rootRunId: f.rootId, runId, toolCallId: third })
  assert.equal(remaining.maxActiveMs, 7000)
  await settleRootToolCall(f.prisma, { rootRunId: f.rootId, runId, toolCallId: third, status: 'confirmed' })
  assert.equal(f.root.goalBudgetState.reservations.at(-1)?.state, 'unknown')
})
test('orchestration waiting never doubles nested active work; known tool overrun remains known', async () => {
  const f = fixture(), runId = randomUUID(), outer = randomUUID(), inner = randomUUID()
  f.root.goalBudgetState.limits.maxToolCalls = 10
  await reserveRootToolCall(f.prisma, { rootRunId: f.rootId, runId, toolCallId: outer, orchestration: true })
  const provider = randomUUID()
  await f.reserve(provider)
  await settleGoalInference(f.prisma, { rootRunId: f.rootId, invocationId: provider,
    status: 'confirmed', inputTokens: 10, outputTokens: 10, activeMs: 500 })
  await reserveRootToolCall(f.prisma, { rootRunId: f.rootId, runId, toolCallId: inner, activeMs: 1000 })
  await settleRootToolCall(f.prisma, { rootRunId: f.rootId, runId, toolCallId: inner,
    status: 'confirmed', activeMs: 1001 })
  await settleRootToolCall(f.prisma, { rootRunId: f.rootId, runId, toolCallId: outer,
    status: 'confirmed', activeMs: 9000 })
  assert.equal(f.root.goalBudgetState.reservations.reduce((sum, r) => sum + r.activeMs, 0), 1501)
  assert.ok(f.root.goalBudgetState.reservations.every((r) => r.state === 'confirmed'))
})

test('child Resume cannot reopen an ordinary coordinator pause; same-work continuations can', async () => {
  const rootId = randomUUID(), childId = randomUUID(), continuationId = randomUUID()
  const root = { id: rootId, goalBudgetRootRunId: rootId, goalOwnerKind: null, goalOwnerId: null,
    status: 'completed', pauseRequestedAt: new Date(), pauseRequestedByUserId: randomUUID(),
    goalBudgetState: initialGoalBudget() }
  const ledger = structuredClone(root.goalBudgetState)
  const rows = new Map([[childId, { continuationOfRunId: null, delegationInvocationId: randomUUID() }],
    [continuationId, { continuationOfRunId: rootId, delegationInvocationId: null }]])
  const tx = { $executeRaw: async () => 1, run: {
    findUniqueOrThrow: async () => root,
    findUnique: async ({ where }: { where: { id: string } }) => rows.get(where.id) ?? null,
    update: async ({ data }: { data: object }) => Object.assign(root, data),
  } } as unknown as Prisma.TransactionClient
  await resumeOrdinaryRootPause(tx, rootId, childId)
  assert(root.pauseRequestedAt, 'resuming only a helper preserves the parent pause')
  await resumeOrdinaryRootPause(tx, rootId, continuationId)
  assert.equal(root.pauseRequestedAt, null)
  assert.deepEqual(root.goalBudgetState, ledger)
})

test('ordinary next input refusal preserves accounting and records its exact observed bounds', async () => {
  const f = fixture()
  Object.assign(f.root, { goalOwnerKind: null, goalOwnerId: null, status: 'running', createdAt: new Date() })
  f.root.goalBudgetState.limits.maxTokens = 500000
  f.root.goalBudgetState.reservations = [{ invocationId: 'settled', state: 'confirmed',
    tokens: 361895, calls: 17, toolCalls: 31, activeMs: 54453 }]
  f.root.goalBudgetState.limits.maxToolCalls = 2000
  f.root.goalBudgetState.limits.maxCalls = 1000
  f.root.goalBudgetState.limits.maxActiveMs = 2700000
  const before = structuredClone(f.root.goalBudgetState)
  await assert.rejects(reserveRootInference(f.prisma, { rootRunId: f.rootId,
    invocationId: 'refused-next-input', inputTokens: 138105, maxOutputTokens: 8192 }),
    { code: 'GOAL_BUDGET_EXHAUSTED' })
  const snapshot = f.root.inferenceAllowanceDenial!
  assert.equal(snapshot.inputCannotFit, true)
  assert.equal(snapshot.tokenLimit, 500000)
  assert.equal(snapshot.tokensUsed, 361895)
  assert.equal(snapshot.inputTokensReserved, 138105)
  assert.equal(snapshot.outputTokensRequested, 8192)
  assert.equal(snapshot.minimumOutputTokensReserved, 1)
  assert.equal(snapshot.completionTokensReserved, 0)
  assert.equal(snapshot.invocationId, 'refused-next-input')
  assert.ok(Number.isFinite(Date.parse(snapshot.recordedAt)))
  assert.deepEqual(f.root.goalBudgetState.limits, before.limits)
  assert.deepEqual(f.root.goalBudgetState, before)
  const oldBudgetSchema = z.object({ limits: GoalLimitsSchema, createdAt: z.string().datetime(),
    reservations: z.array(z.object({ invocationId: z.string(), tokens: z.number(), calls: z.number(),
      toolCalls: z.number(), activeMs: z.number(), state: z.enum(['reserved', 'confirmed', 'unknown', 'unused']),
      orchestration: z.boolean().optional() }).strict()) }).strict()
  assert.deepEqual(oldBudgetSchema.parse(f.root.goalBudgetState), before)
})

test('diagnostic write failure cannot mask the original root admission refusal', async () => {
  const f = fixture()
  f.tx.run.update = async () => { throw new Error('Diagnostic storage unavailable') }
  await assert.rejects(reserveRootInference(f.prisma, { rootRunId: f.rootId,
    invocationId: 'refused-input', inputTokens: 100, maxOutputTokens: 1 }),
    { code: 'GOAL_BUDGET_EXHAUSTED' })
  assert.equal(f.root.goalBudgetState.reservations.length, 0)
})

test('refusal snapshot does not overwrite usage admitted before its diagnostic lock', async () => {
  const f = fixture()
  let reads = 0
  f.tx.run.findUniqueOrThrow = async () => {
    if (++reads === 3) f.root.goalBudgetState.reservations.push({ invocationId: 'sibling-settled',
      state: 'confirmed', tokens: 5, calls: 1, toolCalls: 0, activeMs: 1 })
    return structuredClone(f.root)
  }
  await assert.rejects(reserveRootInference(f.prisma, { rootRunId: f.rootId,
    invocationId: 'refused-input', inputTokens: 100, maxOutputTokens: 1 }),
    { code: 'GOAL_BUDGET_EXHAUSTED' })
  assert.equal(f.root.inferenceAllowanceDenial?.tokensUsed, 0)
  assert.equal(f.root.goalBudgetState.reservations[0]?.invocationId, 'sibling-settled')
  assert.equal(f.root.goalBudgetState.reservations[0]?.tokens, 5)
})


test('uncapped root admits the former 500k refusal and preserves usage through JSON and continuation', async () => {
  const f = fixture()
  f.root.goalBudgetState = initialGoalBudget()
  f.root.goalBudgetState.reservations.push({ invocationId: 'earlier', state: 'confirmed',
    tokens: 361895, calls: 17, toolCalls: 31, activeMs: 54453 })
  const invocationId = randomUUID()
  const admitted = await reserveRootInference(f.prisma, { rootRunId: f.rootId, invocationId,
    inputTokens: 138105, child: true })
  assert.equal(admitted.maxOutputTokens, undefined)
  assert.equal(admitted.maxActiveMs, undefined)
  f.root.goalBudgetState = JSON.parse(JSON.stringify(f.root.goalBudgetState)) as GoalBudgetState
  assert.deepEqual(f.root.goalBudgetState.limits, {})
  await settleRootInference(f.prisma, { rootRunId: f.rootId, invocationId, status: 'confirmed',
    inputTokens: 138105, outputTokens: 8192, activeMs: 90000 })
  assert.equal(f.root.goalBudgetState.reservations.at(-1)?.state, 'confirmed')
  assert.equal(f.root.goalBudgetState.reservations.reduce((sum, r) => sum + r.tokens, 0), 508192)
  await reserveRootToolCall(f.prisma, { rootRunId: f.rootId, runId: 'continued', toolCallId: 'tool' })
  await reserveRootInference(f.prisma, { rootRunId: f.rootId, invocationId: randomUUID(), inputTokens: 150000 })
})

test('uncapped roots still retain unknown usage and enforce explicit per-invocation envelopes', async () => {
  const f = fixture()
  f.root.goalBudgetState = initialGoalBudget()
  const invocationId = randomUUID()
  await reserveRootInference(f.prisma, { rootRunId: f.rootId, invocationId, inputTokens: 10,
    maxOutputTokens: 20, activeMs: 1000 })
  await settleRootInference(f.prisma, { rootRunId: f.rootId, invocationId, status: 'confirmed',
    inputTokens: 10, outputTokens: 21, activeMs: 1000 })
  assert.equal(f.root.goalBudgetState.reservations.at(-1)?.state, 'unknown')
  await assert.rejects(reserveRootInference(f.prisma, { rootRunId: f.rootId,
    invocationId: randomUUID(), inputTokens: 1 }), { code: 'GOAL_USAGE_UNKNOWN' })
})

test('partial root caps constrain omitted output and time; no other default cap is added', async () => {
  const f = fixture()
  f.root.goalBudgetState = initialGoalBudget({ maxTokens: 100, maxActiveMs: 1000 })
  const admitted = await reserveRootInference(f.prisma, { rootRunId: f.rootId,
    invocationId: randomUUID(), inputTokens: 60 })
  assert.equal(admitted.maxOutputTokens, 40)
  assert.equal(admitted.maxActiveMs, 1000)
  assert.deepEqual(f.root.goalBudgetState.limits, { maxTokens: 100, maxActiveMs: 1000 })
})

test('goal activation retains captured limits, age and unknown liabilities without widening', () => {
  const prior = initialGoalBudget({ maxTokens: 100, maxWallMs: 1000 })
  prior.createdAt = '2026-01-01T00:00:00.000Z'
  prior.reservations.push({ invocationId: 'unknown', state: 'unknown', tokens: 10, calls: 1,
    toolCalls: 0, activeMs: 10 })
  for (const supplied of [undefined, { maxCalls: 7, maxTokens: 200 }, { maxTokens: 50 }]) {
    const admitted = admitInitialGoalBudget(prior, supplied)
    assert.equal(admitted.createdAt, prior.createdAt)
    assert.equal(admitted.limits.maxTokens, supplied?.maxTokens === 50 ? 50 : 100)
    assert.equal(admitted.limits.maxWallMs, 1000)
    assert.deepEqual(admitted.reservations, prior.reservations)
  }
  assert.deepEqual(initialGoalBudget().limits, {}, 'admission never mutates the shared default')
})


test('a partial Goal cap waits for outstanding unbounded child liability to settle', async () => {
  const f = fixture()
  f.root.goalBudgetState = initialGoalBudget()
  const invocationId = randomUUID()
  await reserveRootInference(f.prisma, { rootRunId: f.rootId, invocationId, inputTokens: 10, child: true })
  for (const limits of [{ maxTokens: 100 }, { maxActiveMs: 1000 }, { maxWallMs: 1000 }]) {
    assert.throws(() => admitInitialGoalBudget(f.root.goalBudgetState, limits), { code: 'GOAL_CAPACITY_HELD' })
  }
  assert.deepEqual(admitInitialGoalBudget(f.root.goalBudgetState, { maxCalls: 4 }).limits, { maxCalls: 4 })
  await settleRootInference(f.prisma, { rootRunId: f.rootId, invocationId, status: 'confirmed',
    inputTokens: 10, outputTokens: 20, activeMs: 100 })
  const admitted = admitInitialGoalBudget(f.root.goalBudgetState,
    { maxTokens: 100, maxActiveMs: 1000, maxWallMs: 1000 })
  assert.equal(admitted.reservations[0]?.tokens, 30)
  assert.deepEqual(admitted.limits, { maxTokens: 100, maxActiveMs: 1000, maxWallMs: 1000 })
})


test('a wall-only Goal cap bounds in-flight inference and tool deadlines', async () => {
  const f = fixture()
  f.root.goalBudgetState = initialGoalBudget({ maxWallMs: 10000 })
  f.root.goalBudgetState.createdAt = new Date(Date.now() - 2000).toISOString()
  const inference = await reserveRootInference(f.prisma, {
    rootRunId: f.rootId, invocationId: 'wall-inference', inputTokens: 1,
  })
  assert.equal(inference.maxOutputTokens, undefined)
  assert.ok(inference.maxActiveMs !== undefined && inference.maxActiveMs > 0 && inference.maxActiveMs <= 8000)
  const tool = await reserveRootToolCall(f.prisma, { rootRunId: f.rootId,
    runId: f.rootId, toolCallId: 'wall-tool', activeMs: 60000 })
  assert.ok(tool.maxActiveMs > 0 && tool.maxActiveMs <= 8000)
})


test('uncapped ordinary roots still deny inference and tools while paused or cancelled', async () => {
  for (const state of ['pauseRequestedAt', 'cancelRequestedAt'] as const) {
    const f = fixture()
    Object.assign(f.root, { goalOwnerKind: null, goalOwnerId: null, status: 'running', [state]: new Date() })
    f.root.goalBudgetState = initialGoalBudget()
    await assert.rejects(reserveRootInference(f.prisma, { rootRunId: f.rootId,
      invocationId: 'stopped-inference', inputTokens: 1 }), { code: 'GOAL_NOT_ACTIVE' })
    await assert.rejects(reserveRootToolCall(f.prisma, { rootRunId: f.rootId,
      runId: f.rootId, toolCallId: 'stopped-tool' }), { code: 'GOAL_NOT_ACTIVE' })
    assert.deepEqual(f.root.goalBudgetState.reservations, [])
  }
})
