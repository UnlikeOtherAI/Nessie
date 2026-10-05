import assert from 'node:assert/strict'
import test from 'node:test'

import { actorContext } from './uoa-billing-statement-fixtures.js'
import {
  listHeldRunCreditBudgets,
  retryHeldRunCreditBudget,
} from '../src/services/held-run-credit-budgets.js'

const runId = '00000000-0000-4000-8000-000000000099'
const subject = { organizationId: 'uoa-org', teamId: 'uoa-team' }
const origin = {
  organizationId: actorContext.tenant.organizationId,
  teamId: actorContext.tenant.teamId,
  uoaOrgId: subject.organizationId,
  uoaTeamId: subject.teamId,
}

test('held-run recovery requires the same selected UOA team before any query', async () => {
  let queried = false
  const prisma = { $queryRaw: async () => { queried = true; return [] },
    $transaction: async () => { queried = true } }
  await assert.rejects(listHeldRunCreditBudgets(prisma as never,
    actorContext as never, { ...subject, teamId: 'other-team' }, 'uoa-user', true),
  { code: 'UOA_BILLING_CONTEXT_MISMATCH' })
  await assert.rejects(retryHeldRunCreditBudget(prisma as never,
    actorContext as never, { ...subject, teamId: 'other-team' }, runId,
    'uoa-user', true),
  { code: 'UOA_BILLING_CONTEXT_MISMATCH' })
  assert.equal(queried, false)
})

test('held runs include only a conversation this viewer can read', async () => {
  const prisma = { $queryRaw: async () => [{
    run_id: runId, enqueued_at: new Date('2026-10-05T09:00:00.000Z'),
    limit_credits: '12', preparation_status: 'dead',
    thread_id: 'thread-id', thread_title: 'Draft the reply',
    channel_id: 'channel-id', channel_label: 'General',
  }, {
    run_id: '00000000-0000-4000-8000-000000000098',
    enqueued_at: new Date('2026-10-05T08:00:00.000Z'),
    limit_credits: '8', preparation_status: 'pending',
    thread_id: 'private-thread', thread_title: 'Private reply',
    channel_id: 'private-channel', channel_label: 'Private',
  }], run: { findFirst: async ({ where }: { where: { id: string } }) =>
    where.id === runId ? { id: runId, threadId: 'thread-id',
      thread: { channelId: 'channel-id',
        channel: { dashboardId: null, systemChannelType: null } } } : null } }
  const result = await listHeldRunCreditBudgets(prisma as never,
    actorContext as never, subject, 'uoa-user', true)
  assert.deepEqual(result.runs[0]?.conversation, {
    channel_id: 'channel-id', thread_id: 'thread-id', title: 'Draft the reply',
  })
  assert.equal(result.runs.length, 1)
})

test('a failed preparation is retried with a fresh manager but unchanged held run', async () => {
  const writes: Array<Record<string, unknown>> = []
  const tx = {
    runBillingOrigin: { findUnique: async () => origin },
    queueJob: {
      findFirst: async () => ({ status: 'budget_held' }),
      findUnique: async () => ({ id: 'preparation-id', status: 'dead' }),
      updateMany: async (input: Record<string, unknown>) => { writes.push(input); return { count: 1 } },
    },
  }
  const prisma = { $transaction: async (fn: (client: typeof tx) => Promise<unknown>) => fn(tx) }
  const result = await retryHeldRunCreditBudget(prisma as never,
    actorContext as never, subject, runId, 'uoa-user', true)
  assert.deepEqual(result, { status: 'preparing' })
  assert.equal(writes.length, 1)
  assert.deepEqual((writes[0]?.data as Record<string, unknown>).payload,
    { runId, authorizerActorContext: actorContext })
  assert.equal((writes[0]?.data as Record<string, unknown>).status, 'pending')
  assert.equal((writes[0]?.where as Record<string, unknown>).id, 'preparation-id')
})

test('a concurrently preparing run keeps its original claim', async () => {
  let updates = 0
  const tx = {
    runBillingOrigin: { findUnique: async () => origin },
    queueJob: {
      findFirst: async () => ({ status: 'budget_held' }),
      findUnique: async () => ({ id: 'preparation-id', status: 'processing' }),
      updateMany: async () => { updates += 1 },
    },
  }
  const prisma = { $transaction: async (fn: (client: typeof tx) => Promise<unknown>) => fn(tx) }
  assert.deepEqual(await retryHeldRunCreditBudget(prisma as never,
    actorContext as never, subject, runId, 'uoa-user', true), { status: 'preparing' })
  assert.equal(updates, 0)
})

test('a member can reauthorise only a held run with their immutable UOA owner', async () => {
  let preparationRead = 0
  const tx = {
    runBillingOrigin: { findUnique: async () => ({ ...origin, ownerSubject: 'another-owner' }) },
    queueJob: { findFirst: async () => { preparationRead += 1; return null } },
  }
  const prisma = { $transaction: async (fn: (client: typeof tx) => Promise<unknown>) => fn(tx) }
  await assert.rejects(retryHeldRunCreditBudget(prisma as never,
    actorContext as never, subject, runId, 'uoa-user', false),
  { code: 'UOA_BILLING_CONTEXT_MISMATCH' })
  assert.equal(preparationRead, 0)
})
