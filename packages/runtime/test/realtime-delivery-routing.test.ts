import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { Pool } from 'pg'
import { parseChannelId, parseOrganizationId, parseUserId, type WsScope } from '@nessie/schemas'
import { createRealtimeDeliveryRouting, parseRealtimeDeliveryRouting } from '../src/realtime-delivery-routing.js'
import { publishWsEvent } from '../src/realtime-durable-publish.js'
import { listRealtimeEventsAfterCursor } from '../src/realtime-replay.js'
import { mapRealtimeEventRow } from '../src/realtime-publish.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip
const organizationId = parseOrganizationId(randomUUID())
const userId = parseUserId(randomUUID())
const channelId = parseChannelId(randomUUID())
const scopes: WsScope[] = [{ kind: 'organization', organizationId },
  { kind: 'channel', channelId }, { kind: 'user', organizationId, userId }]

test('original routing is a normalized full set and rejects dropped or unknown authority facts', () => {
  const descriptor = createRealtimeDeliveryRouting(scopes)
  assert.deepEqual(createRealtimeDeliveryRouting([...scopes].reverse().concat(scopes)), descriptor)
  assert.deepEqual(parseRealtimeDeliveryRouting(descriptor), descriptor)
  for (const value of [null, undefined, {}, { ...descriptor, version: 2 },
    { ...descriptor, extra: true }, { version: 1, scopes: [{ ...scopes[0], teamId: randomUUID() }] },
    { version: 1, scopes: [{ kind: 'unknown' }] }, { version: 1, scopes: 'invalid' }]) {
    assert.equal(parseRealtimeDeliveryRouting(value), null)
  }
})

test('only a genuinely absent routing column is eligible for an audited legacy-domain proof', () => {
  const row = { id: '1', organization_id: organizationId, channel_id: channelId,
    recipient_user_id: null, event_type: 'call.updated', payload: {}, created_at: new Date() }
  assert.equal(mapRealtimeEventRow(row).deliveryRoutingState, 'legacy')
  assert.equal(mapRealtimeEventRow({ ...row, delivery_routing: null }).deliveryRoutingState, 'legacy')
  assert.equal(mapRealtimeEventRow({ ...row, delivery_routing: createRealtimeDeliveryRouting(scopes) })
    .deliveryRoutingState, 'known')
  for (const descriptor of [{ version: 2, scopes }, {}, { version: 1, scopes: 'invalid' }]) {
    const event = mapRealtimeEventRow({ ...row, delivery_routing: descriptor })
    assert.equal(event.deliveryRouting, null)
    assert.equal(event.deliveryRoutingState, 'invalid', 'malformed new metadata must never become legacy authority')
  }
})

databaseTest('old/new explicit writers preserve original routing without leaking into payload or upgrading NULL', async (t) => {
  const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 2 })
  await pool.query(`INSERT INTO organizations (id, name, created_at, updated_at)
    VALUES ($1, 'PERF07 original routing', now(), now())`, [organizationId])
  t.after(async () => {
    try { await pool.query('DELETE FROM organizations WHERE id = $1', [organizationId]) }
    finally { await pool.end() }
  })
  const message = { type: 'event' as const, event: 'test.routing', data: { private: 'body' },
    ts: new Date().toISOString() }
  const key = `perf07:routing:${randomUUID()}`
  const first = await publishWsEvent(pool, 'perf07_routing_test', { message, scopes, idempotencyKey: key })
  const retry = await publishWsEvent(pool, 'perf07_routing_test', {
    message, scopes: [...scopes].reverse().concat(scopes), idempotencyKey: key,
  })
  assert.equal(retry?.id, first?.id)
  await assert.rejects(publishWsEvent(pool, 'perf07_routing_test', { message, idempotencyKey: key,
    scopes: [...scopes, { kind: 'channel', channelId: parseChannelId(randomUUID()) }] }), /another audience/)
  const oldRead = await pool.query(`SELECT id, organization_id, channel_id, recipient_user_id,
    event_type, payload, created_at FROM realtime_events WHERE id = $1`, [first!.id])
  assert.deepEqual(oldRead.rows[0].payload, message)
  assert.equal('delivery_routing' in oldRead.rows[0], false)
  // An old writer's conflict path cannot erase the new descriptor.
  await pool.query(`INSERT INTO realtime_events
    (organization_id, channel_id, recipient_user_id, event_type, payload, idempotency_key)
    VALUES ($1, $2, $3, $4, $5::jsonb, $6) ON CONFLICT (idempotency_key) DO NOTHING`,
  [organizationId, channelId, userId, message.event, JSON.stringify(message), key])
  const legacyKey = `perf07:legacy:${randomUUID()}`
  await pool.query(`INSERT INTO realtime_events
    (organization_id, channel_id, recipient_user_id, event_type, payload, idempotency_key)
    VALUES ($1, $2, $3, $4, $5::jsonb, $6)`,
  [organizationId, channelId, userId, message.event, JSON.stringify(message), legacyKey])
  const legacy = await publishWsEvent(pool, 'perf07_routing_test', { message, scopes, idempotencyKey: legacyKey })
  assert.equal(legacy?.deliveryRouting, null, 'retry must not manufacture historical original scopes')
  const stored = await pool.query('SELECT delivery_routing FROM realtime_events WHERE id = ANY($1::bigint[])',
    [[first!.id.toString(), legacy!.id.toString()]])
  assert.equal(stored.rows.filter((row) => row.delivery_routing === null).length, 1)
  assert.deepEqual(stored.rows.find((row) => row.delivery_routing !== null)?.delivery_routing,
    createRealtimeDeliveryRouting(scopes))
})

databaseTest('secondary original recipients and channels are valid bounded replay candidates', async (t) => {
  const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 2 })
  const org = parseOrganizationId(randomUUID())
  const firstUser = parseUserId(randomUUID())
  const secondUser = parseUserId(randomUUID())
  const firstChannel = parseChannelId(randomUUID())
  const secondChannel = parseChannelId(randomUUID())
  await pool.query(`INSERT INTO organizations (id, name, created_at, updated_at)
    VALUES ($1, 'PERF07 secondary routing', now(), now())`, [org])
  t.after(async () => {
    try { await pool.query('DELETE FROM organizations WHERE id = $1', [org]) } finally { await pool.end() }
  })
  const message = { type: 'event' as const, event: 'test.secondary', data: {}, ts: new Date().toISOString() }
  const original: WsScope[] = [{ kind: 'organization', organizationId: org },
    { kind: 'channel', channelId: firstChannel }, { kind: 'channel', channelId: secondChannel },
    { kind: 'user', organizationId: org, userId: firstUser },
    { kind: 'user', organizationId: org, userId: secondUser }]
  const first = await publishWsEvent(pool, 'perf07_routing_test', { message, scopes: original })
  const second = await publishWsEvent(pool, 'perf07_routing_test', { message, scopes: original })
  for (const audience of [{ channelIds: [], userId: secondUser },
    { channelIds: [secondChannel], userId: parseUserId(randomUUID()) }]) {
    const replay = await listRealtimeEventsAfterCursor(pool, {
      organizationId: org, afterEventId: first!.id, ...audience,
    })
    assert.equal(replay.cursorReset, undefined)
    assert.deepEqual(replay.events.map((event) => event.id), [second!.id])
    assert.deepEqual(replay.events[0]?.payload, message)
    assert.deepEqual(replay.events[0]?.deliveryRouting, createRealtimeDeliveryRouting(original))
  }
})
