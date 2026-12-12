import assert from 'node:assert/strict'
import test from 'node:test'
import Fastify from 'fastify'
import { API_SECTION_NAMES } from '../src/contracts/api-sections.js'
import { acknowledge, createApiPage } from '../src/lib/api.js'
import { registerApiErrorHandler } from '../src/lib/error-handler.js'
import { routeParams, scalarQuery } from '../src/lib/request-input.js'
import { sectionForApiRoute } from '../src/lib/team-section-hook.js'
import { createLifecycleState } from '../src/lifecycle.js'
import { registerApiRoutes } from '../src/register-api-routes.js'
import { resolveGlobalRateLimitBucket } from '../src/routes/auth-rate-limit.js'
import type { RouteDeps } from '../src/routes/types.js'
import { parseEnabledApiSections } from '../src/sections/registry.js'

test('unset selects the full API, invalid selections never fall back to all sections', () => {
  assert.equal(parseEnabledApiSections(undefined), null)
  assert.deepEqual(parseEnabledApiSections(API_SECTION_NAMES.join(',')), new Set(API_SECTION_NAMES))
  assert.deepEqual(parseEnabledApiSections(' Finance, tables,finance '), new Set(['finance', 'tables']))
  for (const value of ['', ' ', ',identity', 'tasks,', 'unknown', 'constructor', '__proto__']) {
    assert.throws(() => parseEnabledApiSections(value), /NESSIE_API_SECTIONS/)
  }
})

test('a tables process serves health and the real Tables handlers only', async t => {
  const app = Fastify()
  t.after(async () => { await app.close() })
  registerApiErrorHandler(app)
  const deps = {
    lifecycle: createLifecycleState(),
    teamData: { settings: { enabled: false } },
    knowledgeProvider: {},
  } as unknown as RouteDeps
  registerApiRoutes(app, deps, { modelApiKey: '' }, parseEnabledApiSections('tables'))
  const health = await app.inject('/api/health')
  assert.deepEqual(health.json(), { data: { service: 'api', status: 'ok' } })
  const tables = await app.inject('/api/v1/tables')
  assert.equal(tables.json().error.code, 'not_available')
  for (const url of ['/api/tables', '/api/auth/me', '/api/v1/tasks', '/api/v1/billing-platform/ops/health']) {
    const result = await app.inject(url)
    assert.equal(result.statusCode, 404, url)
    assert.equal(result.json().error.code, 'NOT_FOUND', url)
  }
})

test('route ownership preserves team policy and write limits across sections', () => {
  assert.equal(sectionForApiRoute('/api/v1/tasks/search'), 'projects')
  assert.equal(sectionForApiRoute('/api/v1/messaging/search'), 'search')
  assert.equal(sectionForApiRoute('/api/v1/integrations/dashboards/:id'), 'projects')
  assert.equal(sectionForApiRoute('/api/v1/comms/agents/:id/mailbox'), 'comms')
  assert.equal(sectionForApiRoute('/api/v1/agents/:agentId/conversations'), undefined)
  assert.equal(sectionForApiRoute('/api/v1/agents/:agentId', 'PUT'), 'admin')
  assert.equal(sectionForApiRoute('/api/v1/finance/clients/:id'), 'finance')
  assert.equal(sectionForApiRoute('/api/v1/executors/:id/coding-sessions'), 'dev')
  assert.equal(sectionForApiRoute('/api/v1/inference/teams/:teamId/model-catalog'), 'admin')
  const bucket = (routePath: string) => resolveGlobalRateLimitBucket({ method: 'POST', isPublic: false, routePath })
  assert.equal(bucket('/api/v1/workflows/agents/:agentId/triggers'), 'agentWriteIp')
  assert.equal(bucket('/api/v1/agents/runs/:id/cancel'), null)
  assert.equal(bucket('/api/v1/messaging/threads/:threadId/messages'), 'threadMessageIp')
})

test('scalar inputs reject repeated values and JSON pages have one metadata location', async t => {
  assert.throws(() => routeParams({}, 'id'))
  assert.throws(() => routeParams({ id: '' }, 'id'))
  assert.deepEqual(acknowledge(), { data: { ok: true } })
  const app = Fastify()
  t.after(async () => { await app.close() })
  registerApiErrorHandler(app)
  const meta = { hasMore: false, nextCursor: null, prevCursor: null }
  app.get('/records/:id', async request => {
    const { id } = routeParams(request.params, 'id')
    const { q } = scalarQuery.parse(request.query)
    return createApiPage({ items: [{ id, q }], meta })
  })
  const page = await app.inject('/records/one?q=a')
  assert.deepEqual(page.json(), { data: { items: [{ id: 'one', q: 'a' }] }, meta })
  const rejected = await app.inject('/records/one?q=a&q=b')
  assert.equal(rejected.statusCode, 400)
  assert.equal(rejected.json().error.code, 'VALIDATION_ERROR')
})
