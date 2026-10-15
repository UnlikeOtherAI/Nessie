import assert from 'node:assert/strict'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'

import { resolveRunTriggerDelivery } from '../src/run-trigger-lineage.js'

const input = { runId: 'continued', agentId: 'agent', threadId: 'thread', organizationId: 'org' }
type Row = { id: string; triggerId: string | null; triggerDeliveryId: string | null;
  continuationOfRunId: string | null; principalUserId: string | null }
const initial: Row = { id: 'initial', triggerId: 'trigger', triggerDeliveryId: 'receipt',
  continuationOfRunId: null, principalUserId: 'owner' }
const continued: Row = { id: 'continued', triggerId: 'trigger', triggerDeliveryId: null,
  continuationOfRunId: 'initial', principalUserId: 'owner' }
const fake = (rows: Row[]) => ({ run: { findFirst: async (query: {
  where: { id: string; agentId: string; threadId: string; thread: { channel: { organizationId: string } } }
}) => {
  assert.deepEqual(query.where, { id: query.where.id, agentId: input.agentId, threadId: input.threadId,
    thread: { channel: { organizationId: input.organizationId } } })
  return rows.find(row => row.id === query.where.id) ?? null
} } }) as unknown as PrismaClient

test('physical continuation resolves its initial unique receipt under exact agent/thread/organisation authority', async () => {
  assert.deepEqual(await resolveRunTriggerDelivery(fake([continued, initial]), input), {
    triggerId: 'trigger', triggerDeliveryId: 'receipt', sourceRunId: 'initial',
  })
  assert.equal(continued.triggerDeliveryId, null)
})

test('missing ancestry, trigger mismatch and changed private principal grant no dispatch authority', async () => {
  for (const rows of [[continued], [continued, { ...initial, triggerId: 'other-trigger' }],
    [continued, { ...initial, principalUserId: 'other-owner' }],
    [continued, { ...initial, triggerId: null }]]) {
    assert.equal(await resolveRunTriggerDelivery(fake(rows), input), null)
  }
})

test('cyclic or oversized continuation ancestry grants no dispatch authority', async () => {
  assert.equal(await resolveRunTriggerDelivery(fake([{ ...continued, continuationOfRunId: 'continued' }]), input), null)
  const rows = Array.from({ length: 65 }, (_, i) => ({ ...continued,
    id: i === 0 ? 'continued' : `run-${i}`, continuationOfRunId: `run-${i + 1}` }))
  assert.equal(await resolveRunTriggerDelivery(fake(rows), input), null)
})
