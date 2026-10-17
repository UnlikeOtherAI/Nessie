import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import test from 'node:test'
import { parseUoaRevocationKeys, verifyUoaRevocationDelivery } from '../src/uoa-revocation-signature.js'

const secret = 'a-dedicated-consumer-secret-at-least-forty-three-bytes-long'
const now = Date.parse('2026-10-17T21:00:00Z')
const timestamp = String(now / 1000)
const audience = 'nessie.example'
const event = { id: 'event-1', schema_version: 1, revision: 8,
  occurred_at: '2026-10-16T21:00:00Z', scope: 'connection', client_domain: audience,
  org_id: 'org-a', connection_id: 'connection-a' }
const keys = new Map([['current', secret], ['previous', secret + '-old']])
const delivery = (body: unknown = { version: 1, audience, event }, keyId = 'current') => {
  const rawBody = Buffer.from(JSON.stringify(body))
  const signature = createHmac('sha256', keys.get(keyId) ?? secret).update(`${timestamp}.`).update(rawBody).digest('hex')
  return { rawBody, signature, timestamp, keyId, keys, audience, now }
}

test('fresh signed delivery accepts an older event and an overlap key', () => {
  assert.deepEqual(verifyUoaRevocationDelivery(delivery()), { ok: true, event })
  assert.equal(verifyUoaRevocationDelivery(delivery(undefined, 'previous')).ok, true)
})

test('signature binds exact bytes, key id and delivery timestamp', () => {
  const original = delivery()
  for (const patch of [{ rawBody: Buffer.concat([original.rawBody, Buffer.from(' ')]) },
    { keyId: 'unknown' }, { signature: 'f'.repeat(64) }, { timestamp: String(Number(timestamp) - 1) },
    { signature: 'f' }, { signature: ['x'] }, { timestamp: [timestamp] }]) {
    assert.equal(verifyUoaRevocationDelivery({ ...original, ...patch }).ok, false)
  }
})

test('stale and future deliveries are refused without using event age', () => {
  assert.equal(verifyUoaRevocationDelivery({ ...delivery(), now: now + 300_001 }).ok, false)
  assert.equal(verifyUoaRevocationDelivery({ ...delivery(), now: now - 300_001 }).ok, false)
})

test('both consumer bindings must match and unknown protocol fields fail closed', () => {
  for (const body of [{ version: 1, audience: 'other.example', event },
    { version: 1, audience, event: { ...event, client_domain: 'other.example' } },
    { version: 2, audience, event }, { version: 1, audience, event, profile: {} },
    { version: 1, audience, event: { ...event, schema_version: 2 } }]) {
    assert.equal(verifyUoaRevocationDelivery(delivery(body)).ok, false)
  }
})

test('every scope requires its stable ids and refuses contradictory scope ids', () => {
  for (const patch of [{ org_id: undefined }, { connection_id: undefined }, { team_id: 'team-a' },
    { scope: 'team', connection_id: undefined }, { scope: 'user', user_id: 'subject-a' },
    { revision: -1 }, { occurred_at: 'yesterday' }]) {
    assert.equal(verifyUoaRevocationDelivery(delivery({ version: 1, audience, event: { ...event, ...patch } })).ok, false)
  }
  for (const scope of [{ scope: 'user', user_id: 'subject-a' }, { scope: 'organisation', org_id: 'org-a' },
    { scope: 'product_org', org_id: 'org-a', user_id: 'subject-a' },
    { scope: 'team', org_id: 'org-a', team_id: 'team-a' }]) {
    const { connection_id: _connection, org_id: _org, ...common } = event
    assert.equal(verifyUoaRevocationDelivery(delivery({ version: 1, audience, event: { ...common, ...scope } })).ok, true)
  }
})

test('malformed and oversized signed payloads are refused', () => {
  for (const rawBody of [Buffer.from('{'), Buffer.from([0xff]), Buffer.alloc(65_537), Buffer.alloc(0)]) {
    const signature = createHmac('sha256', secret).update(`${timestamp}.`).update(rawBody).digest('hex')
    assert.equal(verifyUoaRevocationDelivery({ ...delivery(), rawBody, signature }).ok, false)
  }
})

test('dedicated key configuration is bounded and never echoes invalid key material', () => {
  assert.equal(parseUoaRevocationKeys(undefined).size, 0)
  assert.equal(parseUoaRevocationKeys(JSON.stringify({ current: secret })).get('current'), secret)
  for (const raw of ['{secret-material', 'null', '[]', '{}', '{"a":"short"}',
    JSON.stringify({ a: secret, b: secret, c: secret, d: secret })]) {
    assert.throws(() => parseUoaRevocationKeys(raw), { message: 'UOA_REVOCATION_KEYS_INVALID' })
  }
})
