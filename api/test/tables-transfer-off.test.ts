import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import Fastify from 'fastify'

import { registerTableTransferRoutes } from '../src/routes/tables/transfer.js'

// With Tables off (`NESSIE_TEAM_DATA=off`), the import and export routes do
// not exist for anyone, exactly as the other `/api/v1/tables` routes: each answers
// `not_available` before it reads a file, a team or a database.
// docs/plans/2026-11-17-team-databases/access-and-agents.md → "API"

test('with Tables off, the four import and export routes answer not_available', async (t) => {
  const touched: string[] = []
  const app = Fastify()
  registerTableTransferRoutes(app, {
    teamData: { settings: { enabled: false } },
    requireActorContext: () => { touched.push('actor'); return null },
  } as never, { source: { knowledgeAccessFor: async () => { touched.push('documents'); throw new Error('read') } } as never })
  t.after(() => app.close())
  const routes: Array<['GET' | 'POST', string]> = [
    ['POST', '/api/v1/tables/imports/preview'],
    ['POST', '/api/v1/tables/imports'],
    ['GET', `/api/v1/tables/imports/${randomUUID()}`],
    ['POST', '/api/v1/tables/venues/export'],
  ]
  for (const [method, url] of routes) {
    const response = await app.inject({ method, url, ...(method === 'POST' ? { payload: { format: 'csv' } } : {}) })
    assert.equal(response.statusCode, 404, `${method} ${url}`)
    assert.equal(response.json().error.code, 'not_available', `${method} ${url}`)
  }
  assert.deepEqual(touched, [], 'nothing was read: not the session, not a file')
})
