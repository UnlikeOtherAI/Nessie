import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import { Prisma, type PrismaClient } from '@prisma/client'
import { type GoalMetadata } from '@nessie/schemas'
import { admitInitialGoalBudget, initialGoalBudget, initializeRootBudget, reserveGoalInference, settleGoalInference,
  resumeOrdinaryRootPause, reserveRootInference, reserveRootToolCall, settleRootToolCall,
  reserveGoalToolCall, settleRootInference, type GoalBudgetState } from '../src/goal-budget.js'
import { admitGoalResume } from '../src/goal-resume.js'

const fixture = () => {
  const rootId = randomUUID(), ownerId = randomUUID()
  const metadata: GoalMetadata = { revisions: [{ revision: 1, spec: { schemaVersion: 1, objective: 'Answer',
    criteria: [{ id: 'answer', requirement: 'Answer', required: true }] }, bytes: 'Answer', sha256: 'a'.repeat(64),
    authorizedByUserId: randomUUID(), admittedAt: new Date().toISOString(), sourceLineage: {
      sourceMessageId: randomUUID(), sourceRunId: rootId, basis: [], privateSources: [],
    } }], cursor: 0, noProgressTurns: 0, suspension: null, pausedAt: null, settledRunIds: [],
      evidence: [], budgetRootRunId: rootId }
  const root = { id: rootId,
    goalBudgetRootRunId: rootId, goalOwnerKind: 'outcome_job', goalOwnerId: ownerId,
    goalBudgetState: initialGoalBudget({ maxTokens: 100, maxCalls: 4, maxToolCalls: 2, maxActiveMs: 10000,
      maxWallMs: 100000 }) }
  const owner = { id: ownerId, status: 'working', goalMetadata: metadata }
  let tail = Promise.resolve()
  // Every unknown here is one a live execution observed itself.
  const tx = { $executeRaw: async () => 1, $queryRaw: async () => [],
    run: { findUniqueOrThrow: async () => structuredClone(root),
      update: async ({ data }: { data: { goalBudgetState?: GoalBudgetState } }) => {
        Object.assign(root, structuredClone(data))
      } },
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
test('concurrent callers exceed advisory root targets while retaining every reservation', async () => {
  const f = fixture()
  const results = await Promise.all([f.reserve(), f.reserve(), f.reserve()])
  assert.equal(results.length, 3)
  assert.equal(f.root.goalBudgetState.reservations.reduce((sum, r) => sum + r.tokens, 0), 180)
  assert.equal(f.owner.goalMetadata.suspension, null)
  for (const r of f.root.goalBudgetState.reservations) await settleGoalInference(f.prisma, {
    rootRunId: f.rootId, invocationId: r.invocationId, status: 'confirmed', inputTokens: 10,
    outputTokens: r.tokens - 10, activeMs: 100 })
  await f.reserve()
})


test('missing authoritative usage retains its full liability and the next calls are admitted', async () => {
  const f = fixture(), invocationId = randomUUID()
  await f.reserve(invocationId)
  await settleGoalInference(f.prisma, { rootRunId: f.rootId, invocationId, status: 'confirmed' })
  assert.equal(f.root.goalBudgetState.reservations[0]!.state, 'unknown')
  assert.equal(f.root.goalBudgetState.reservations[0]!.tokens, 60)
  await f.reserve()
  await reserveGoalToolCall(f.prisma, { rootRunId: f.rootId, runId: f.rootId, toolCallId: randomUUID() })
  assert.equal(f.root.goalBudgetState.reservations.length, 3)
  assert.equal(f.root.goalBudgetState.reservations[0]!.tokens, 60, 'the unknown liability is never released')
  assert.equal(f.owner.goalMetadata.suspension, null)
})

test('Goal helper return admits past unknown root usage; only the owner state refuses', async () => {
  const f = fixture(), invocationId = randomUUID()
  await f.reserve(invocationId)
  await settleGoalInference(f.prisma, { rootRunId: f.rootId, invocationId, status: 'unknown' })
  const binding = { goalOwnerKind: 'outcome_job', goalOwnerId: f.owner.id,
    goalRevision: 1, goalBudgetRootRunId: f.rootId }
  assert.equal((await admitGoalResume(f.tx as unknown as Prisma.TransactionClient, binding)).goalBudgetRootRunId,
    f.rootId)
  f.owner.goalMetadata.suspension = { reason: 'user_pause', detail: 'Paused by owner' }
  await assert.rejects(admitGoalResume(f.tx as unknown as Prisma.TransactionClient, binding),
    { code: 'GOAL_NOT_ACTIVE' }, 'a user pause still refuses')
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
  await reserveGoalToolCall(f.prisma, { rootRunId: f.rootId, runId, toolCallId: randomUUID() })
  assert.equal(f.root.goalBudgetState.reservations.length, 3)
})

test('negative settlement components cannot cancel each other into plausible usage', async () => {
  const f = fixture(), invocationId = randomUUID()
  await f.reserve(invocationId)
  await assert.rejects(settleGoalInference(f.prisma, { rootRunId: f.rootId, invocationId,
    status: 'confirmed', inputTokens: -10, outputTokens: 20, activeMs: 500 }))
  assert.equal(f.root.goalBudgetState.reservations[0]?.state, 'reserved')
})
test('child inference retains requested capacity beyond advisory root targets', async () => {
  const f = fixture()
  const reservation = await reserveGoalInference(f.prisma, { rootRunId: f.rootId, invocationId: randomUUID(),
    inputTokens: 10, maxOutputTokens: 85, activeMs: 10000, child: true })
  assert.equal(reservation.maxOutputTokens, 85)
  assert.equal(reservation.maxActiveMs, 10000)
  assert.equal(f.root.goalBudgetState.reservations[0]?.tokens, 95)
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
  assert.equal(first.maxOutputTokens, 80)
  const next = await reserveRootInference(f.prisma, { rootRunId: f.rootId, invocationId: randomUUID(),
    inputTokens: 1, maxOutputTokens: 500, activeMs: 1, initialLimits: { ...initialLimits, maxTokens: 1000 },
    initialUsage: { tokens: 0, calls: 0, toolCalls: 0, activeMs: 0 } })
  assert.equal(next.maxOutputTokens, 500)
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

test('children and the parent can both finish beyond a captured target', async () => {
  const f = fixture()
  await f.reserve(randomUUID(), 90)
  const child = await reserveGoalInference(f.prisma, { rootRunId: f.rootId, invocationId: randomUUID(),
    inputTokens: 1, maxOutputTokens: 90, activeMs: 1, child: true })
  const parent = await f.reserve(randomUUID(), 90)
  assert.equal(child.maxOutputTokens, 90)
  assert.equal(parent.maxOutputTokens, 80)
  assert.equal(f.owner.goalMetadata.suspension, null)
})


test('three siblings do not wait on numerical targets and an unknown sibling stops none of them', async () => {
  const f = fixture()
  const ids = ['first', 'second', 'third']
  await Promise.all(ids.map(invocationId => reserveRootInference(f.prisma, {
    rootRunId: f.rootId, invocationId, inputTokens: 20, maxOutputTokens: 50, activeMs: 1000, child: true,
  })))
  assert.equal(f.root.goalBudgetState.reservations.length, 3)
  await settleRootInference(f.prisma, { rootRunId: f.rootId, invocationId: 'third', status: 'unknown' })
  await f.reserve()
  assert.equal(f.root.goalBudgetState.reservations.find(r => r.invocationId === 'third')?.tokens, 70)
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
  assert.deepEqual([a.maxActiveMs, b.maxActiveMs], [6000, 6000])
  await reserveRootToolCall(f.prisma, { rootRunId: f.rootId, runId, toolCallId: randomUUID() })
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
  assert.equal(remaining.maxActiveMs, undefined)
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

test('a captured 500k target admits the next input and preserves all prior usage', async () => {
  const f = fixture()
  f.root.goalBudgetState.limits.maxTokens = 500000
  f.root.goalBudgetState.createdAt = '2026-01-01T00:00:00.000Z'
  f.root.goalBudgetState.reservations = [{ invocationId: 'settled', state: 'confirmed',
    tokens: 361895, calls: 17, toolCalls: 31, activeMs: 54453 }]
  const admitted = await reserveRootInference(f.prisma, { rootRunId: f.rootId,
    invocationId: 'next-input', inputTokens: 138105, maxOutputTokens: 8192 })
  assert.equal(admitted.maxOutputTokens, 8192)
  assert.equal(admitted.maxActiveMs, undefined)
  assert.equal(f.root.goalBudgetState.reservations[0]?.tokens, 361895)
  assert.equal(f.owner.goalMetadata.suspension, null)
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

test('uncapped roots retain an overrun envelope as unknown liability and keep admitting', async () => {
  const f = fixture()
  f.root.goalBudgetState = initialGoalBudget()
  const invocationId = randomUUID()
  await reserveRootInference(f.prisma, { rootRunId: f.rootId, invocationId, inputTokens: 10,
    maxOutputTokens: 20, activeMs: 1000 })
  await settleRootInference(f.prisma, { rootRunId: f.rootId, invocationId, status: 'confirmed',
    inputTokens: 10, outputTokens: 21, activeMs: 1000 })
  assert.equal(f.root.goalBudgetState.reservations.at(-1)?.state, 'unknown')
  assert.equal(f.root.goalBudgetState.reservations.at(-1)?.tokens, 31)
  const next = await reserveRootInference(f.prisma, { rootRunId: f.rootId,
    invocationId: randomUUID(), inputTokens: 1 })
  assert.equal(next.maxOutputTokens, undefined)
})

test('partial root targets do not introduce output or execution deadlines', async () => {
  const f = fixture()
  f.root.goalBudgetState = initialGoalBudget({ maxTokens: 100, maxActiveMs: 1000 })
  const admitted = await reserveRootInference(f.prisma, { rootRunId: f.rootId,
    invocationId: randomUUID(), inputTokens: 60 })
  assert.equal(admitted.maxOutputTokens, undefined)
  assert.equal(admitted.maxActiveMs, undefined)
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


test('advisory Goal targets preserve outstanding unbounded child reservations', async () => {
  const f = fixture()
  f.root.goalBudgetState = initialGoalBudget()
  const invocationId = randomUUID()
  await reserveRootInference(f.prisma, { rootRunId: f.rootId, invocationId, inputTokens: 10, child: true })
  for (const limits of [{ maxTokens: 100 }, { maxActiveMs: 1000 }, { maxWallMs: 1000 }]) {
    assert.equal(admitInitialGoalBudget(f.root.goalBudgetState, limits).reservations[0]?.state, 'reserved')
  }
  assert.deepEqual(admitInitialGoalBudget(f.root.goalBudgetState, { maxCalls: 4 }).limits, { maxCalls: 4 })
  await settleRootInference(f.prisma, { rootRunId: f.rootId, invocationId, status: 'confirmed',
    inputTokens: 10, outputTokens: 20, activeMs: 100 })
  const admitted = admitInitialGoalBudget(f.root.goalBudgetState,
    { maxTokens: 100, maxActiveMs: 1000, maxWallMs: 1000 })
  assert.equal(admitted.reservations[0]?.tokens, 30)
  assert.deepEqual(admitted.limits, { maxTokens: 100, maxActiveMs: 1000, maxWallMs: 1000 })
})


test('a wall-clock target never shortens inference or tool transport deadlines', async () => {
  const f = fixture()
  f.root.goalBudgetState = initialGoalBudget({ maxWallMs: 10000 })
  f.root.goalBudgetState.createdAt = new Date(Date.now() - 2000).toISOString()
  const inference = await reserveRootInference(f.prisma, {
    rootRunId: f.rootId, invocationId: 'wall-inference', inputTokens: 1,
  })
  assert.equal(inference.maxOutputTokens, undefined)
  assert.equal(inference.maxActiveMs, undefined)
  const tool = await reserveRootToolCall(f.prisma, { rootRunId: f.rootId,
    runId: f.rootId, toolCallId: 'wall-tool', activeMs: 60000 })
  assert.equal(tool.maxActiveMs, 60000)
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


test('expired settlement retries the original receipt and records actual usage once', async () => {
  const f = fixture(), id = randomUUID()
  await f.reserve(id)
  const update = f.tx.run.update
  let attempts = 0
  f.tx.run.update = async input => {
    attempts += 1
    if (attempts === 1) throw new Prisma.PrismaClientKnownRequestError('Transaction already closed', {
      code: 'P2028', clientVersion: 'test',
    })
    return update(input)
  }
  const settlement = { rootRunId: f.rootId, invocationId: id, status: 'confirmed' as const,
    inputTokens: 10, outputTokens: 5, activeMs: 100 }
  await settleRootInference(f.prisma, settlement)
  await settleRootInference(f.prisma, settlement)
  assert.equal(attempts, 2)
  assert.equal(f.root.goalBudgetState.reservations.length, 1)
  assert.equal(f.root.goalBudgetState.reservations[0]!.state, 'confirmed')
  assert.equal(f.root.goalBudgetState.reservations[0]!.tokens, 15)
})

test('settlement retry recognises an already committed receipt', async () => {
  const f = fixture(), id = randomUUID()
  await f.reserve(id)
  const update = f.tx.run.update
  let writes = 0
  f.tx.run.update = async input => {
    writes += 1
    await update(input)
    throw new Prisma.PrismaClientKnownRequestError('Transaction result unavailable', {
      code: 'P2028', clientVersion: 'test',
    })
  }
  await settleRootInference(f.prisma, { rootRunId: f.rootId, invocationId: id, status: 'confirmed',
    inputTokens: 10, outputTokens: 5, activeMs: 100 })
  assert.equal(writes, 1)
  assert.equal(f.root.goalBudgetState.reservations.length, 1)
  assert.equal(f.root.goalBudgetState.reservations[0]!.tokens, 15)
})

test('persistent transaction failure retains liability and stops after three attempts', async () => {
  const f = fixture(), id = randomUUID()
  await f.reserve(id)
  const failure = new Prisma.PrismaClientKnownRequestError('Transaction expired', { code: 'P2028', clientVersion: 'test' })
  let attempts = 0
  f.tx.run.update = async () => { attempts += 1; throw failure }
  await assert.rejects(settleRootInference(f.prisma, { rootRunId: f.rootId, invocationId: id, status: 'confirmed',
    inputTokens: 10, outputTokens: 5, activeMs: 100 }), error => error === failure)
  assert.equal(attempts, 3)
  assert.equal(f.root.goalBudgetState.reservations[0]!.state, 'reserved')
  assert.equal(f.root.goalBudgetState.reservations[0]!.tokens, 60)
})

test('settlement does not retry a non-transaction failure', async () => {
  const f = fixture(), id = randomUUID()
  await f.reserve(id)
  const failure = new Prisma.PrismaClientKnownRequestError('Foreign key refusal', { code: 'P2003', clientVersion: 'test' })
  let attempts = 0
  f.tx.run.update = async () => { attempts += 1; throw failure }
  await assert.rejects(settleRootInference(f.prisma, { rootRunId: f.rootId, invocationId: id, status: 'confirmed',
    inputTokens: 10, outputTokens: 5, activeMs: 100 }), error => error === failure)
  assert.equal(attempts, 1)
})

test('tool and inference reservations recover from transient transaction expiry with bounded timeout', async () => {
  const f = fixture(), runId = randomUUID(), toolCallId = randomUUID(), invocationId = randomUUID()
  const expired = new Prisma.PrismaClientKnownRequestError('Transaction already closed', {
    code: 'P2028', clientVersion: 'test',
  })
  const seenOptions: Array<{ maxWait?: number; timeout?: number } | undefined> = []
  const baseTx = f.prisma.$transaction.bind(f.prisma)
  let remainingFailures = 1
  f.prisma.$transaction = (async <T>(fn: (client: unknown) => Promise<T>,
    options?: { maxWait?: number; timeout?: number }) => {
    seenOptions.push(options)
    if (remainingFailures > 0) { remainingFailures -= 1; throw expired }
    return baseTx(fn as never)
  }) as PrismaClient['$transaction']
  const tool = await reserveRootToolCall(f.prisma, { rootRunId: f.rootId, runId, toolCallId, activeMs: 1000 })
  assert.equal(tool.replay, false)
  remainingFailures = 1
  const inference = await reserveRootInference(f.prisma, {
    rootRunId: f.rootId, invocationId, inputTokens: 10, maxOutputTokens: 20,
  })
  assert.equal(inference.reservationId, invocationId)
  assert.ok(seenOptions.every(opt => opt?.maxWait === 10_000 && opt?.timeout === 15_000))
})
