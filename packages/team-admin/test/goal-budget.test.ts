import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import type { PrismaClient } from '@prisma/client'
import type { GoalMetadata } from '@nessie/schemas'
import { admitInitialGoalBudget, initialGoalBudget, initializeRootBudget, reserveGoalInference, settleGoalInference,
  reserveRootInference, reserveRootToolCall, reserveGoalToolCall, type GoalBudgetState } from '../src/goal-budget.js'

const fixture = () => {
  const rootId = randomUUID(), ownerId = randomUUID()
  const metadata: GoalMetadata = { revisions: [{ revision: 1, spec: { schemaVersion: 1, objective: 'Answer',
    criteria: [{ id: 'answer', requirement: 'Answer', required: true }] }, bytes: 'Answer', sha256: 'a'.repeat(64),
    authorizedByUserId: randomUUID(), admittedAt: new Date().toISOString(), sourceLineage: {
      sourceMessageId: randomUUID(), sourceRunId: rootId, basis: [], privateSources: [],
    } }], cursor: 0, noProgressTurns: 0, suspension: null, pausedAt: null, settledRunIds: [],
      evidence: [], budgetRootRunId: rootId }
  const root = { id: rootId, goalOwnerKind: 'outcome_job', goalOwnerId: ownerId,
    goalBudgetState: initialGoalBudget({ maxTokens: 100, maxCalls: 4, maxToolCalls: 2, maxActiveMs: 10000,
      maxWallMs: 100000 }) }
  const owner = { id: ownerId, status: 'working', goalMetadata: metadata }
  let tail = Promise.resolve()
  const tx = { $executeRaw: async () => 1,
    run: { findUniqueOrThrow: async () => structuredClone(root),
      update: async ({ data }: { data: { goalBudgetState: GoalBudgetState } }) => { root.goalBudgetState = structuredClone(data.goalBudgetState) } },
    outcomeJob: { findUniqueOrThrow: async () => structuredClone(owner),
      update: async ({ data }: { data: { goalMetadata: GoalMetadata } }) => { owner.goalMetadata = structuredClone(data.goalMetadata) } } }
  const prisma = { run: tx.run, $transaction: async <T>(fn: (client: unknown) => Promise<T>) => {
    const before = tail; let release!: () => void
    tail = new Promise<void>((resolve) => { release = resolve }); await before
    try { return await fn(tx) } finally { release() }
  } } as unknown as PrismaClient
  const reserve = (id = randomUUID(), tokens = 60) => reserveGoalInference(prisma, {
    rootRunId: rootId, invocationId: id, inputTokens: 10, maxOutputTokens: tokens - 10, activeMs: 1000,
  })
  return { prisma, root, rootId, owner, reserve }
}
test('concurrent callers include outstanding root reservations even with no delegation row', async () => {
  const f = fixture()
  const results = await Promise.allSettled([f.reserve(), f.reserve()])
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 2)
  assert.equal(f.root.goalBudgetState.reservations.reduce((sum, r) => sum + r.tokens, 0), 100)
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
  await reserveGoalToolCall(f.prisma, { rootRunId: f.rootId, runId, toolCallId: randomUUID() })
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
  await f.reserve(randomUUID(), 90)
  await assert.rejects(reserveGoalInference(f.prisma, { rootRunId: f.rootId, invocationId: randomUUID(),
    inputTokens: 1, maxOutputTokens: 9, activeMs: 1, child: true }), { code: 'GOAL_CHILD_CAPACITY' })
  assert.equal(f.owner.goalMetadata.suspension, null)
  const final = await reserveGoalInference(f.prisma, { rootRunId: f.rootId, invocationId: randomUUID(),
    inputTokens: 1, maxOutputTokens: 9, activeMs: 1 })
  assert.equal(final.maxOutputTokens, 9)
})

test('eager initialization captures proven baseline once without dummy inference spend', async () => {
  const f = fixture()
  Object.assign(f.root, { goalOwnerKind: null, goalOwnerId: null, goalBudgetState: null,
    createdAt: new Date(), status: 'pending' })
  await initializeRootBudget(f.prisma, { rootRunId: f.rootId, initialLimits: {
    maxTokens: 100, maxCalls: 4, maxToolCalls: 2, maxActiveMs: 10000, maxWallMs: 100000 },
    initialUsage: { tokens: 0, calls: 0, toolCalls: 0, activeMs: 0 } })
  assert.equal(f.root.goalBudgetState.reservations.length, 1)
  assert.equal(f.root.goalBudgetState.reservations[0]?.calls, 0)
  assert.equal(f.root.goalBudgetState.reservations[0]?.invocationId, 'prior-root-usage')
})

test('explicit goal admission refuses unknown historical baseline', () => {
  assert.throws(() => admitInitialGoalBudget(null), { code: 'ROOT_ALLOWANCE_MISSING' })
})
