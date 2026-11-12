import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import test from 'node:test'
import type { PrismaClient, Prisma } from '@prisma/client'
import { registerCommsWebhookRoutes } from '../src/routes/comms-webhooks.js'
import type { RouteDeps } from '../src/routes/types.js'
import { metaApp } from './comms-meta-fixture.js'

const secret = 'isolated-slack-signing-secret'
const sign = (raw: string, timestamp = String(Math.floor(Date.now() / 1000))) => ({
  'content-type': 'application/json', 'x-slack-request-timestamp': timestamp,
  'x-slack-signature': 'v0=' + createHmac('sha256', secret).update('v0:' + timestamp + ':' + raw).digest('hex'),
})

test('Slack intake verifies challenge and exact bytes before queuing only a deduplicated routing hint', async t => {
  const old = process.env.NESSIE_COMMS_SLACK_SIGNING_SECRET
  process.env.NESSIE_COMMS_SLACK_SIGNING_SECRET = secret
  t.after(() => { if (old === undefined) delete process.env.NESSIE_COMMS_SLACK_SIGNING_SECRET
    else process.env.NESSIE_COMMS_SLACK_SIGNING_SECRET = old })
  const receipts = new Map<string, unknown>()
  let available = true
  let writes = 0
  const prisma = { $executeRaw: async (sql: Prisma.Sql) => {
    writes++
    if (!available) throw new Error('queue unavailable')
    const key = sql.values.find(value => typeof value === 'string' && value.startsWith('comms-receipt:')) as string
    assert.ok(key)
    if (receipts.has(key)) return 0
    receipts.set(key, JSON.parse(sql.values[1] as string))
    return 1
  } } as unknown as PrismaClient
  const app = metaApp()
  registerCommsWebhookRoutes(app, { prisma } as RouteDeps)
  t.after(() => app.close())
  const url = '/api/comms/webhooks/slack'
  const challenge = JSON.stringify({ type: 'url_verification', challenge: 'challenge' })
  assert.equal((await app.inject({ method: 'POST', url, payload: challenge,
    headers: { 'content-type': 'application/json' } })).statusCode, 401)
  assert.equal((await app.inject({ method: 'POST', url, payload: challenge, headers: sign(challenge) })).json().challenge,
    'challenge')
  assert.equal(writes, 0)
  const raw = JSON.stringify({ type: 'event_callback', team_id: 'T1', event_id: 'E1',
    event: { type: 'message', channel: 'private-DM', text: 'private contents' } })
  for (const [body, headers] of [[raw + ' ', sign(raw)], [raw, sign(raw, String(Math.floor(Date.now() / 1000) - 600))]] as const) {
    assert.equal((await app.inject({ method: 'POST', url, payload: body, headers })).statusCode, 401)
  }
  assert.equal(writes, 0)
  for (let i = 0; i < 2; i++) {
    assert.equal((await app.inject({ method: 'POST', url, payload: raw, headers: sign(raw) })).statusCode, 200)
  }
  assert.equal(receipts.size, 1)
  const receipt = [...receipts.values()][0] as Record<string, unknown>
  assert.deepEqual(Object.keys(receipt).sort(), ['deliveryId', 'externalTenantId', 'provider', 'receivedAt', 'version'])
  assert.doesNotMatch(JSON.stringify(receipt), /private-DM|private contents|x-slack-signature/)
  available = false
  const failed = await app.inject({ method: 'POST', url, payload: raw, headers: sign(raw) })
  assert.equal(failed.statusCode, 503)
  assert.equal(failed.headers['retry-after'], '5')
})

test('Graph intake authenticates every subscription before storing IDs and nonce digests', async t => {
  const queued: unknown[] = []
  const subscription = { id: '11111111-1111-4111-8111-111111111111',
    connectionId: '22222222-2222-4222-8222-222222222222', clientState: 'private-nonce' }
  const prisma = {
    commsSubscription: { findMany: async () => [subscription] },
    $executeRaw: async (sql: Prisma.Sql) => { queued.push(JSON.parse(sql.values[1] as string)); return 1 },
  } as unknown as PrismaClient
  const app = metaApp()
  registerCommsWebhookRoutes(app, { prisma } as RouteDeps)
  t.after(() => app.close())
  const url = '/api/comms/webhooks/microsoft'
  const valid = { subscriptionId: 'graph-subscription', clientState: subscription.clientState,
    resourceData: { body: 'private message' } }
  assert.equal((await app.inject({ method: 'POST', url, payload: { value: [valid, { ...valid, clientState: 'wrong' }] } })).statusCode, 401)
  assert.equal(queued.length, 0)
  assert.equal((await app.inject({ method: 'POST', url, payload: { value: [valid] } })).statusCode, 200)
  assert.equal(queued.length, 1)
  assert.doesNotMatch(JSON.stringify(queued), /private-nonce|private message|resourceData/)
})
