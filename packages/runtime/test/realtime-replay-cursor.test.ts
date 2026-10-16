import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { Pool } from 'pg'
import { listRealtimeEventsAfterCursor, parseRealtimeResumeCursor } from '../src/realtime.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

test('resume parsing distinguishes cold start from invalid input within the bigint domain', () => {
  for (const value of [undefined, '', ' ', '0', '000']) {
    assert.deepEqual(parseRealtimeResumeCursor(value), { kind: 'cold' })
  }
  assert.deepEqual(parseRealtimeResumeCursor(' 42 '), { kind: 'resume', eventId: 42n })
  assert.deepEqual(parseRealtimeResumeCursor('9223372036854775807'), {
    kind: 'resume', eventId: 9_223_372_036_854_775_807n,
  })
  for (const value of ['-1', '1.5', '1e3', 'invalid', '9223372036854775808', '9'.repeat(1_000_000)]) {
    assert.deepEqual(parseRealtimeResumeCursor(value), { kind: 'invalid' })
  }
})

const seed = async () => {
  const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 3 })
  const organizationId = randomUUID()
  const foreignOrganizationId = randomUUID()
  const userId = randomUUID()
  const channelId = randomUUID()
  await pool.query(`INSERT INTO organizations (id, name, created_at, updated_at)
    SELECT id, 'PERF07 replay cursor', now(), now() FROM unnest($1::uuid[]) id`,
  [[organizationId, foreignOrganizationId]])
  const insert = async (options: {
    organizationId?: string; recipientUserId?: string | null; channelId?: string | null;
    expired?: boolean; id?: bigint
  } = {}) => {
    const row = { organizationId: options.organizationId ?? organizationId,
      userId: options.recipientUserId === undefined ? userId : options.recipientUserId,
      channelId: options.channelId ?? null }
    const result = await pool.query<{ id: string }>(`INSERT INTO realtime_events
      (organization_id, recipient_user_id, channel_id, event_type, payload, created_at${options.id ? ', id' : ''})
      VALUES ($1, $2, $3, 'test.replay', '{"fixture":"private-replay-body"}',
        now() - make_interval(secs => $4)${options.id ? ', $5' : ''}) RETURNING id::text`,
    [row.organizationId, row.userId, row.channelId, options.expired ? 90_000 : 0,
      ...(options.id ? [options.id] : [])])
    return BigInt(result.rows[0]!.id)
  }
  const read = (afterEventId: bigint, channelIds: string[] = []) => listRealtimeEventsAfterCursor(pool, {
    organizationId, userId, channelIds, afterEventId,
  })
  return { pool, organizationId, foreignOrganizationId, userId, channelId, insert, read,
    cleanup: async () => {
      try { await pool.query('DELETE FROM organizations WHERE id = ANY($1::uuid[])',
        [[organizationId, foreignOrganizationId]]) } finally { await pool.end() }
    } }
}

databaseTest('empty, pruned, expired, foreign and future resume points require explicit recovery', async (t) => {
  const fixture = await seed()
  t.after(fixture.cleanup)
  const reset = { events: [], truncated: false, cursorReset: 'replay_cursor_unavailable' }
  assert.deepEqual(await fixture.read(0n), { events: [], truncated: false })
  assert.deepEqual(await fixture.read(1n), reset, 'an empty retained log cannot prove a resumed client is current')
  const cursor = await fixture.insert()
  const next = await fixture.insert()
  const assertColdRecovery = async (after: bigint, expected: bigint[]) => {
    const result = await fixture.read(after)
    assert.equal(result.cursorReset, 'replay_cursor_unavailable')
    assert.equal(result.truncated, false)
    assert.deepEqual(result.events.map((event) => event.id), expected,
      'refused cursors return bounded retained candidates for fresh delivery authorization')
  }
  const valid = await fixture.read(cursor)
  assert.deepEqual(valid.events.map((event) => event.id), [next])
  assert.equal(valid.cursorReset, undefined)
  assert.equal((await fixture.read(next)).cursorReset, undefined, 'valid empty catch-up is not a gap')
  await assertColdRecovery(next + 100_000n, [cursor, next])
  await fixture.pool.query('DELETE FROM realtime_events WHERE id = $1', [cursor])
  await assertColdRecovery(cursor, [next])
  const expired = await fixture.insert({ expired: true })
  await assertColdRecovery(expired, [next])
  const foreign = await fixture.insert({ organizationId: fixture.foreignOrganizationId })
  await assertColdRecovery(foreign, [next])
  const otherRecipient = await fixture.insert({ recipientUserId: randomUUID() })
  await assertColdRecovery(otherRecipient, [next])
  await fixture.pool.query('DELETE FROM realtime_events WHERE organization_id = $1', [fixture.organizationId])
  assert.deepEqual(await fixture.read(next), reset, 'pruning the entire retained history still signals recovery')
})

databaseTest('legitimate channel and recipient resume origins do not introduce repeated gap work', async (t) => {
  const fixture = await seed()
  t.after(fixture.cleanup)
  const channelCursor = await fixture.insert({ channelId: fixture.channelId, recipientUserId: null })
  const recipientCursor = await fixture.insert()
  const next = await fixture.insert()
  for (const [cursor, expected] of [[channelCursor, [recipientCursor, next]], [recipientCursor, [next]]] as const) {
    const result = await fixture.read(cursor, [fixture.channelId])
    assert.equal(result.cursorReset, undefined)
    assert.deepEqual(result.events.map((event) => event.id), expected)
    assert.equal((await fixture.read(next, [fixture.channelId])).cursorReset, undefined)
  }
  assert.equal((await fixture.read(channelCursor)).cursorReset, 'replay_cursor_unavailable',
    'losing the cursor channel narrows authority and requires an entitled REST read')
})

databaseTest('replay preserves bigint precision and rejects out-of-range SQL input', async (t) => {
  const fixture = await seed()
  t.after(fixture.cleanup)
  const high = 4_000_000_000_000_000_000n + BigInt(`0x${randomUUID().slice(0, 8)}`)
  await fixture.insert({ id: high })
  await fixture.insert({ id: high + 1n })
  assert.deepEqual((await fixture.read(high)).events.map((event) => event.id), [high + 1n])
  for (const invalid of [-1n, 9_223_372_036_854_775_808n]) {
    const result = await fixture.read(invalid)
    assert.equal(result.cursorReset, 'replay_cursor_invalid')
    assert.equal(result.truncated, false)
    assert.deepEqual(result.events.map((event) => event.id), [high, high + 1n])
  }
})

databaseTest('a retention commit cannot split cursor validation from the replay snapshot', async (t) => {
  const fixture = await seed()
  t.after(fixture.cleanup)
  const cursor = await fixture.insert()
  const next = await fixture.insert()
  const reader = await fixture.pool.connect()
  try {
    await reader.query('BEGIN ISOLATION LEVEL REPEATABLE READ')
    await reader.query('SELECT id FROM realtime_events WHERE id = $1', [cursor])
    // A real second connection commits pruning while the reader's snapshot is
    // held. The replay must either retain its complete old view, or (a fresh
    // statement below) explicitly refuse; it must never claim partial coverage.
    await fixture.pool.query('DELETE FROM realtime_events WHERE id = $1', [cursor])
    const held = await listRealtimeEventsAfterCursor(reader, {
      afterEventId: cursor, channelIds: [], organizationId: fixture.organizationId, userId: fixture.userId,
    })
    assert.equal(held.cursorReset, undefined)
    assert.deepEqual(held.events.map((event) => event.id), [next])
    await reader.query('COMMIT')
    const fresh = await fixture.read(cursor)
    assert.equal(fresh.cursorReset, 'replay_cursor_unavailable')
    assert.deepEqual(fresh.events.map((event) => event.id), [next])
  } finally { await reader.query('ROLLBACK'); reader.release() }
})
