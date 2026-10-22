import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { Pool } from 'pg'
import type { WsScope } from '@nessie/schemas'
import { listRealtimeEventsAfterCursor, publishWsEvent } from '../src/realtime.js'
import type { WsEventMessage } from '../src/realtime-publish.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('team directory delivery is durable, idempotent, ordered and isolated in replay', async () => {
  const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 2 })
  const organizationId = randomUUID(), teamA = randomUUID(), teamB = randomUUID(), userId = randomUUID()
  const teamScope = (teamId: string): WsScope[] => [{ kind: 'team', organizationId, teamId }]
  const message: WsEventMessage = { type: 'event', event: 'directory.updated',
    data: { kind: 'project', id: randomUUID() }, ts: new Date(0).toISOString() }
  try {
    await pool.query('INSERT INTO organizations (id,name,created_at,updated_at) VALUES ($1,$2,now(),now())',
      [organizationId, 'Synthetic team replay'])
    const input = { scopes: teamScope(teamA), message, idempotencyKey: `team-replay:${randomUUID()}` }
    const first = await publishWsEvent(pool, 'nessie_realtime', input)
    const duplicate = await publishWsEvent(pool, 'nessie_realtime', input)
    assert.ok(first)
    assert.equal(duplicate?.id, first.id)
    assert.equal(Number((await pool.query('SELECT count(*) FROM realtime_events WHERE organization_id=$1', [organizationId])).rows[0].count), 1)
    const read = (teamId?: string, orgId = organizationId) => listRealtimeEventsAfterCursor(pool,
      { afterEventId: 0n, channelIds: [], organizationId: orgId, userId, teamId })
    assert.equal((await read(teamA)).events.length, 1)
    assert.equal((await read(teamB)).events.length, 0)
    assert.equal((await read()).events.length, 0)
    assert.equal((await read(teamA, randomUUID())).events.length, 0)
    await assert.rejects(publishWsEvent(pool, 'nessie_realtime', { ...input, scopes: teamScope(teamB) }),
      /another audience or event/)
    const second = await publishWsEvent(pool, 'nessie_realtime', { ...input,
      idempotencyKey: `team-replay:${randomUUID()}` })
    assert.ok(second && second.id > first.id)
    // A team+private-agent audience has extra authorization predicates. It
    // must retain live delivery, rather than acquire team-wide replay access.
    assert.equal(await publishWsEvent(pool, 'nessie_realtime', { message,
      scopes: [...teamScope(teamA), { kind: 'agent', agentId: randomUUID() }] }), null)
    assert.equal((await read(teamA)).events.length, 2)
  } finally {
    await pool.query('DELETE FROM organizations WHERE id=$1', [organizationId])
    await pool.end()
  }
})
