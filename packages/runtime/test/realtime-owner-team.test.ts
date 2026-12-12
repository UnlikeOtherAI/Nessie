import assert from 'node:assert/strict'
import test from 'node:test'
import type { Pool } from 'pg'
import { WsScopeSchema } from '@nessie/schemas'
import { publishWsEvent } from '../src/realtime-durable-publish.js'

test('a team-bound owner hint cannot enter the recipient-only replay ledger', async () => {
  const statements: string[] = []
  const pool = { query: async (sql: string) => { statements.push(sql); return { rows: [] } },
    connect: () => { throw new Error('must not create an audience-losing replay row') },
  } as unknown as Pool
  const scope = WsScopeSchema.parse({ kind: 'user', organizationId: '84000000-0000-4000-8000-000000000001',
    userId: '84000000-0000-4000-8000-000000000002', teamId: '84000000-0000-4000-8000-000000000003' })
  const result = await publishWsEvent(pool, 'test_realtime', { scopes: [scope], message: {
    type: 'event', event: 'directory.updated', data: { kind: 'contact-list', id: '84000000-0000-4000-8000-000000000004' },
    ts: '2026-10-22T12:00:00.000Z',
  } })
  assert.equal(result, null)
  assert.deepEqual(statements, ['SELECT pg_notify($1, $2)'])
})
