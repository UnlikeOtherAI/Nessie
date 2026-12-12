import assert from 'node:assert/strict'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import { reserveRootToolCall, settleRootToolCall, RunInvocationFencedError, reserveRunInvocation,
  renewRunInvocationLease, settleRunInvocation, type GoalBudgetState } from '@nessie/team-admin'
import { createContextAdmissionFixture } from './context-admission.fixture.js'
import { createInvocationFixture, fixtureSql } from './run-invocation.fixture.js'

const ids = { runId: '66666666-6666-4666-8666-666666666666',
  executorToken: 'f1111111-1111-4111-8111-111111111111', agentId: 'agent', userId: 'person',
  organizationId: 'org', teamId: 'team', channelId: 'room', projectId: 'project' }
const execution = { runId: ids.runId, executorToken: ids.executorToken }
const amount = { tokens: 100, calls: 1, toolCalls: 0, activeMs: 1000 }

test('authorization fixture settles the actual owned reservation and refuses foreign epochs atomically', async () => {
  const fixture = createContextAdmissionFixture(ids)
  const prisma = fixture as unknown as PrismaClient
  const input = { rootRunId: ids.runId, runId: ids.runId, toolCallId: 'first', execution, activeMs: 1000 }
  await reserveRootToolCall(prisma, input)
  const before = structuredClone(await fixture.run.findUniqueOrThrow())
  await assert.rejects(settleRootToolCall(prisma, { ...input,
    execution: { ...execution, executorToken: 'foreign' }, status: 'unused' }), RunInvocationFencedError)
  assert.deepEqual(await fixture.run.findUniqueOrThrow(), before)
  await settleRootToolCall(prisma, { ...input, status: 'confirmed', activeMs: 50 })
  const [receipt] = await fixture.runInvocation.findMany({ where: { id: `tool:${ids.runId}:first` } })
  assert.equal(receipt?.state, 'confirmed')
  assert.equal(receipt?.actualToolCalls, 1)
  assert(receipt?.settledAt instanceof Date)
  const budget = (await fixture.run.findUniqueOrThrow()).goalBudgetState as GoalBudgetState
  assert.equal(budget.reservations[0]?.state, 'confirmed')
  await reserveRootToolCall(prisma, { ...input, toolCallId: 'second' })
  assert.equal((await fixture.runInvocation.findMany({ where: { state: 'reserved' } })).length, 1)
})

test('authorization fixture rolls back prior JSON and receipt writes on transaction failure', async () => {
  const fixture = createContextAdmissionFixture(ids)
  const before = structuredClone(await fixture.run.findUniqueOrThrow())
  await assert.rejects(fixture.$transaction(async tx => {
    await reserveRunInvocation(tx as never, { execution, rootRunId: ids.runId,
      id: 'entered', kind: 'inference', amount })
    await tx.run.update({ data: { goalBudgetState: { poisoned: true } } })
    throw new Error('failed after both durable writes')
  }), /failed after both durable writes/)
  assert.deepEqual(await fixture.run.findUniqueOrThrow(), before)
  assert.deepEqual(await fixture.runInvocation.findMany({ where: {} }), [])
  await assert.rejects(reserveRootToolCall(fixture as unknown as PrismaClient, {
    rootRunId: ids.runId, runId: ids.runId, toolCallId: 'wrong-epoch',
    execution: { ...execution, executorToken: 'foreign' },
  }), RunInvocationFencedError)
  assert.deepEqual(await fixture.run.findUniqueOrThrow(), before)
  assert.deepEqual(await fixture.runInvocation.findMany({ where: {} }), [])
})

test('invocation SQL fake preserves lease expiry, conditional renewal and closed late evidence', async () => {
  const root = { id: ids.runId, executorToken: ids.executorToken, status: 'running' }
  const fixture = createInvocationFixture(root)
  const tx = { $queryRaw: async (...args: unknown[]) => fixture.query(fixtureSql(args)),
    $executeRaw: async (...args: unknown[]) => fixture.execute(fixtureSql(args)) } as never
  await reserveRunInvocation(tx, { execution, rootRunId: ids.runId, id: 'physical', kind: 'inference', amount })
  const row = fixture.rows.get('physical')!
  assert.equal(await renewRunInvocationLease(tx, { id: 'missing', execution }), false)
  await assert.rejects(settleRunInvocation(tx, { execution, rootRunId: ids.runId, id: 'missing',
    state: 'unused' }), RunInvocationFencedError)
  assert.equal(await renewRunInvocationLease(tx, { id: 'physical',
    execution: { ...execution, executorToken: 'foreign' } }), false)
  assert.equal(await renewRunInvocationLease(tx, { id: 'physical', execution }), true)
  row.reconcileAfter = new Date(0)
  assert.equal(await renewRunInvocationLease(tx, { id: 'physical', execution }), false)
  assert.equal(await settleRunInvocation(tx, { execution, rootRunId: ids.runId, id: 'physical',
    state: 'confirmed', actual: { ...amount, tokens: 200 } }), false)
  assert.equal(row.state, 'closed_unknown')
  assert.equal(row.closedReason, 'owner_lease_expired')
  assert.equal(row.actualTokens, 200)
  assert.equal(await settleRunInvocation(tx, { execution, rootRunId: ids.runId, id: 'physical',
    state: 'unused', actual: { tokens: 0, calls: 0, toolCalls: 0, activeMs: 0 } }), false)
  assert.equal(row.state, 'closed_unknown')
  assert.equal(row.actualTokens, 200)
  await assert.rejects(settleRunInvocation(tx, { execution, rootRunId: 'foreign-root', id: 'physical',
    state: 'unused' }), RunInvocationFencedError)
  assert.throws(() => fixture.query({ text: 'UPDATE run_invocations UNMODELLED', values: [] }), /unmodelled/)
})
