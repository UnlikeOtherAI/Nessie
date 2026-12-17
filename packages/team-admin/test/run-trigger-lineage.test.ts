import assert from 'node:assert/strict'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'

import { isOccurrenceThread } from '../src/agent-trigger-route.js'
import { occurrenceDeliveryOf, resolveRunOccurrenceDelivery, resolveRunTriggerDelivery }
  from '../src/run-trigger-lineage.js'

/**
 * What the lineage makes of the chain its one recursive read returns. The read
 * itself (scope, the stop at a receipt, the loop mark) is proved on Postgres in
 * `run-trigger-lineage-db.test.ts`.
 */

const input = { runId: 'continued', agentId: 'agent', threadId: 'thread', organizationId: 'org' }
type Row = { id: string; trigger_id: string | null; trigger_delivery_id: string | null;
  continuation_of_run_id: string | null; principal_user_id: string | null; cycle: boolean }
const initial: Row = { id: 'initial', trigger_id: 'trigger', trigger_delivery_id: 'receipt',
  continuation_of_run_id: null, principal_user_id: 'owner', cycle: false }
const continued: Row = { id: 'continued', trigger_id: 'trigger', trigger_delivery_id: null,
  continuation_of_run_id: 'initial', principal_user_id: 'owner', cycle: false }
const fake = (rows: Row[], receipts: Record<string, { runThreadId: string | null }> = {}) => ({
  $queryRaw: async () => rows,
  agentTriggerDelivery: { findFirst: async (query: { where: { id: string; triggerId: string } }) => {
    assert.equal(query.where.triggerId, 'trigger')
    return receipts[query.where.id] ?? null
  } },
}) as unknown as PrismaClient

test('physical continuation resolves its initial unique receipt', async () => {
  assert.deepEqual(await resolveRunTriggerDelivery(fake([continued, initial]), input), {
    triggerId: 'trigger', triggerDeliveryId: 'receipt', sourceRunId: 'initial',
  })
})

test('missing ancestry, a loop, trigger mismatch and changed private principal grant no dispatch authority', async () => {
  for (const rows of [[], [continued], [continued, { ...initial, trigger_id: 'other-trigger' }],
    [continued, { ...initial, principal_user_id: 'other-owner' }],
    [continued, { ...initial, trigger_id: null }],
    [continued, { ...continued, id: 'initial', continuation_of_run_id: 'continued' },
      { ...continued, cycle: true }]]) {
    assert.equal(await resolveRunTriggerDelivery(fake(rows), input), null)
    assert.deepEqual(await resolveRunOccurrenceDelivery(fake(rows), input), { kind: 'invalid' },
      `rejected ancestry ${JSON.stringify(rows.map(row => row.id))} is invalid, never none`)
  }
})

test('no receipt in a sound ancestry is none: the caller compares with the target', async () => {
  const alone: Row = { ...continued, continuation_of_run_id: null }
  for (const rows of [[alone], [continued, { ...initial, trigger_delivery_id: null }]]) {
    assert.deepEqual(await resolveRunOccurrenceDelivery(fake(rows), input), { kind: 'none' })
    assert.equal(await resolveRunTriggerDelivery(fake(rows), input), null)
  }
})

test('a continuation in a routine\'s own conversation is held to its root receipt\'s thread', async () => {
  // The occurrence was queued in `thread` (its report thread); the trigger's target is elsewhere.
  const trigger = { targetThreadId: 'target' }
  const occurrence = await resolveRunOccurrenceDelivery(
    fake([continued, initial], { receipt: { runThreadId: 'thread' } }), input)
  assert.deepEqual(occurrence, { kind: 'found', runThreadId: 'thread' })
  assert.equal(isOccurrenceThread({ trigger, delivery: occurrenceDeliveryOf(occurrence), run: { threadId: 'thread' } }),
    true, 'the continuation is admitted where its occurrence runs')
  // Without the lineage the continuation has no delivery and falls back to the target: refused.
  assert.equal(isOccurrenceThread({ trigger, delivery: null, run: { threadId: 'thread' } }), false)
  assert.deepEqual(await resolveRunOccurrenceDelivery(fake([continued, initial]), input), { kind: 'invalid' },
    'a receipt the lineage names but that does not exist is refused')
})
