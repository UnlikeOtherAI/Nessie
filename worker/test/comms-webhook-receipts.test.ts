import assert from 'node:assert/strict'
import { createHash, createHmac } from 'node:crypto'
import test from 'node:test'
import type { Prisma, PrismaClient } from '@prisma/client'
import { processCommsWebhookJob } from '../src/control/comms-webhook.js'

test('Slack receipts wake zero, one or several active connections without storing webhook content', async () => {
  for (const count of [0, 1, 3]) {
    const active = Array.from({ length: count }, (_, index) => ({ id: 'owner-' + index, status: 'active' }))
    const all = [...active, { id: 'disconnected', status: 'disconnected' }]
    const queued = new Map<string, unknown>()
    const prisma = {
      commsConnection: { findMany: async (input: { where: Record<string, unknown> }) => {
        assert.deepEqual(input.where, { provider: 'slack', status: 'active', externalTenantId: 'T1' })
        return all.filter(row => row.status === input.where.status)
      } },
      message: { create: async () => assert.fail('webhook cannot store content for an owner') },
      $executeRaw: async (sql: Prisma.Sql) => {
        const key = sql.values.find(value => typeof value === 'string' && value.startsWith('comms-webhook-incremental:')) as string
        queued.set(key, JSON.parse(sql.values[1] as string))
        return 1
      },
    } as unknown as PrismaClient
    const receipt = { version: 1 as const, provider: 'slack' as const, externalTenantId: 'T1',
      deliveryId: 'event-1', receivedAt: '2026-01-01T00:00:00.000Z' }
    await processCommsWebhookJob({ prisma }, receipt)
    await processCommsWebhookJob({ prisma }, receipt)
    assert.deepEqual([...queued.values()], active.map(row => ({ connectionId: row.id })))
    assert.equal(queued.size, count)
  }
})

test('retained Slack jobs use saved arrival freshness and never raw message persistence', async t => {
  const previous = process.env.NESSIE_COMMS_SLACK_SIGNING_SECRET
  process.env.NESSIE_COMMS_SLACK_SIGNING_SECRET = 'legacy-fixture-secret'
  t.after(() => { if (previous === undefined) delete process.env.NESSIE_COMMS_SLACK_SIGNING_SECRET
    else process.env.NESSIE_COMMS_SLACK_SIGNING_SECRET = previous })
  const rawBody = JSON.stringify({ type: 'event_callback', team_id: 'T1', event_id: 'E1',
    event: { type: 'message', text: 'private message' } })
  const receivedAt = '2026-01-01T00:00:00.000Z'
  const timestamp = String(Date.parse(receivedAt) / 1000)
  const headers = { 'x-slack-request-timestamp': timestamp, 'x-slack-signature': 'v0=' +
    createHmac('sha256', 'legacy-fixture-secret').update('v0:' + timestamp + ':' + rawBody).digest('hex') }
  let reads = 0
  const prisma = { commsConnection: { findMany: async () => { reads++; return [] } } } as unknown as PrismaClient
  await processCommsWebhookJob({ prisma }, { provider: 'slack', rawBody, headers, receivedAt })
  assert.equal(reads, 1, 'a delayed authentic delivery still wakes sync')
  await processCommsWebhookJob({ prisma }, { provider: 'slack', rawBody, headers,
    receivedAt: '2026-01-01T00:10:00.000Z' })
  await processCommsWebhookJob({ prisma }, { provider: 'slack', rawBody: rawBody + ' ', headers, receivedAt })
  assert.equal(reads, 1, 'stale-at-arrival and tampered deliveries wake nothing')
})

test('a replaced Graph subscription cannot wake or expire the new subscription', async () => {
  let writes = 0
  const prisma = {
    commsSubscription: { findFirst: async () => ({ clientState: 'replacement-nonce' }),
      updateMany: async () => { writes++; return { count: 1 } } },
    $executeRaw: async () => { writes++; return 1 },
  } as unknown as PrismaClient
  await processCommsWebhookJob({ prisma }, { version: 1, provider: 'microsoft', deliveryId: 'event',
    receivedAt: new Date().toISOString(), subscriptions: [{ id: 'old-sub', connectionId: 'same-connection',
      clientStateHash: createHash('sha256').update('old-nonce').digest('hex'), lifecycleEvent: 'subscriptionRemoved' }] })
  assert.equal(writes, 0)
})
