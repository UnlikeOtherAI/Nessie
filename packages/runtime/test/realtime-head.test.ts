import assert from 'node:assert/strict'
import test from 'node:test'
import { Pool } from 'pg'
import { randomUUID } from 'node:crypto'
import { PgRealtimeTransport } from '../src/realtime.js'

test('head reads one organization-scoped aggregate and no retained event payloads', async () => {
  let queries = 0
  const pool = { query: async (sql: string, values: unknown[]) => {
    queries += 1
    assert.match(sql, /MAX\(id\)/)
    assert.match(sql, /WHERE organization_id = \$1/)
    assert.doesNotMatch(sql, /payload|event_type/)
    assert.deepEqual(values, ['selected-organization'])
    return { rows: [{ id: '291' }] }
  } } as unknown as Pool
  const transport = new PgRealtimeTransport(pool, 'postgresql://unused')
  assert.equal(await transport.readRealtimeHead('selected-organization'), 291n)
  assert.equal(queries, 1)
})


const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('head does not advance past another organization and executes one SQL read', async () => {
  const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 2 })
  const organizationIds = [randomUUID(), randomUUID()] as const
  try {
    for (const id of organizationIds) {
      await pool.query('INSERT INTO organizations (id,name,created_at,updated_at) VALUES ($1,$2,now(),now())',
        [id, 'Synthetic shell head'])
    }
    const insert = (id: string) => pool.query<{ id: string }>(
      `INSERT INTO realtime_events (organization_id,event_type,payload,created_at)
       VALUES ($1,'directory.updated','{}'::jsonb,now()) RETURNING id::text`, [id])
    const own = await insert(organizationIds[0])
    const other = await insert(organizationIds[1])
    const ownId = own.rows[0]?.id
    const otherId = other.rows[0]?.id
    assert.ok(ownId)
    assert.ok(otherId)
    assert.ok(BigInt(otherId) > BigInt(ownId))
    let reads = 0
    const reader = { query: async (sql: string, values: unknown[]) => {
      reads += 1
      return pool.query(sql, values)
    } } as unknown as Pool
    const transport = new PgRealtimeTransport(reader, 'postgresql://unused')
    assert.equal(await transport.readRealtimeHead(organizationIds[0]), BigInt(ownId))
    assert.equal(reads, 1)
  } finally {
    await pool.query('DELETE FROM realtime_events WHERE organization_id = ANY($1::uuid[])', [organizationIds])
    await pool.query('DELETE FROM organizations WHERE id = ANY($1::uuid[])', [organizationIds])
    await pool.end()
  }
})
