import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import Fastify from 'fastify'
import type { AuthorizedActionContext, TableRefusalCode } from '@nessie/schemas'
import { teamDatabaseRefusal, type TeamDataConnections } from '@nessie/team-data'

import { registerTablesRoutes } from '../src/routes/tables/index.js'
import { tableRefusalStatus } from '../src/routes/tables/respond.js'
import type { RouteDeps } from '../src/routes/types.js'

// The statuses the plan gives each refusal, without a database: a team
// database that is being created answers 409 with `Retry-After: 2`, one that
// cannot be opened 503, a missing table 404, a validation refusal 400 and a
// limit 422. docs/plans/2026-11-17-team-databases/access-and-agents.md → "API"

const LIMITS = { maxTables: 200, maxColumns: 300, maxRows: 250_000, maxBytes: 2 ** 31 }

const appWith = (options: { enabled?: boolean; refusal?: Parameters<typeof teamDatabaseRefusal>[0];
  teamId?: string | undefined }) => {
  const app = Fastify()
  const teamData = {
    settings: { enabled: options.enabled ?? true, limits: LIMITS },
    withTeamDatabase: async () => { throw teamDatabaseRefusal(options.refusal ?? 'database_unavailable') },
  } as unknown as TeamDataConnections
  const actor = { actor: { actorType: 'user', actorId: randomUUID(), roles: ['admin'] },
    tenant: { organizationId: randomUUID(), teamId: 'teamId' in options ? options.teamId : randomUUID() },
    actionContext: { requestId: randomUUID() } } as AuthorizedActionContext
  registerTablesRoutes(app, {
    prisma: {}, teamData, requireActorContext: () => actor, requireUserActor: () => true,
  } as unknown as RouteDeps)
  return app
}

const errorOf = (body: string) => (JSON.parse(body) as { error: { code: string; details?: { refusals: unknown[] } } })
  .error

test('a database being created is 409 with Retry-After: 2', async () => {
  const response = await appWith({ refusal: 'database_being_created' })
    .inject({ method: 'GET', url: `/api/v1/tables/${randomUUID()}` })
  assert.equal(response.statusCode, 409)
  assert.equal(response.headers['retry-after'], '2')
  assert.equal(errorOf(response.body).code, 'database_being_created')
  assert.equal(errorOf(response.body).details?.refusals.length, 1)
})

test('a database that cannot be opened is 503', async () => {
  const response = await appWith({ refusal: 'database_unavailable' })
    .inject({ method: 'GET', url: `/api/v1/tables/${randomUUID()}/history` })
  assert.equal(response.statusCode, 503)
  assert.equal(errorOf(response.body).code, 'database_unavailable')
  assert.equal(response.headers['retry-after'], undefined)
})

test('Tables off, or no selected team, answers not_available before anything else', async () => {
  const off = await appWith({ enabled: false }).inject({ method: 'GET', url: '/api/v1/tables' })
  assert.equal(off.statusCode, 404)
  assert.equal(errorOf(off.body).code, 'not_available')
  const noTeam = await appWith({ teamId: undefined }).inject({ method: 'GET', url: `/api/v1/tables/${randomUUID()}` })
  assert.equal(noTeam.statusCode, 404)
  assert.equal(errorOf(noTeam.body).code, 'not_available')
})

test('every refusal code has the status the plan gives its kind', () => {
  const expected: Array<[TableRefusalCode, number]> = [
    ['database_being_created', 409], ['database_unavailable', 503], ['not_available', 404],
    ['unknown_field', 400], ['count_mismatch', 400], ['invalid_document', 400], ['widen_needs_person', 400],
    ['limit_tables', 422], ['limit_rows', 422], ['limit_filter_rows', 422], ['limit_cell_text', 422],
  ]
  for (const [code, status] of expected) assert.equal(tableRefusalStatus(code), status, code)
})
