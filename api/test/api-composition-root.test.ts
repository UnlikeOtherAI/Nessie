import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import test from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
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

/**
 * The API entrypoint is a composition root, not a script (2026-09-05 review,
 * FO3-5).
 *
 * `api/src/index.ts` used to parse the repo-root `.env`, call
 * `createServerContext()` and construct a model-usage accumulator at module
 * scope.
 * Importing it therefore read the filesystem, mutated `process.env`, opened a
 * Prisma pool — and, in a hosted mode with no `NESSIE_AUTH_SECRET`, called
 * `process.exit(1)` from inside an import. That made the refusal untestable
 * and made every importer (a test wanting `buildApp`, a caller wanting
 * `createCorsOriginChecker`) inherit all of it.
 *
 * The composition-root checks cover two properties:
 *  - importing the module with `DATABASE_URL` and `NESSIE_AUTH_SECRET` unset
 *    in `selfHosted` mode completes, in a child process, with exit code 0;
 *  - the missing-secret refusal is a thrown `ServerConfigurationError` that a
 *    caller can catch, verified in organization-administration.test.ts.
 */

const execFileAsync = promisify(execFile)

const apiDir = fileURLToPath(new URL('..', import.meta.url))
const indexUrl = pathToFileURL(fileURLToPath(new URL('../src/index.ts', import.meta.url))).href

const childEnv = (): NodeJS.ProcessEnv => {
  const env = {
    ...process.env,
    NESSIE_MODE: 'selfHosted',
    // The missing secret is the only thing wrong with this deployment. Object
    // storage is named because `loadConfig` refuses the default `filesystem`
    // provider outside `local` (horizontal-scaling invariant 7) and would
    // otherwise throw first, hiding the refusal this test is about.
    NESSIE_STORAGE_PROVIDER: 's3',
    NESSIE_STORAGE_BUCKET: 'nessie',
  }
  delete env.DATABASE_URL
  delete env.NESSIE_AUTH_SECRET
  return env
}

test('importing the API entrypoint has no side effects: no config load, no pool, no exit', async () => {
  const script = [
    `const mod = await import(${JSON.stringify(indexUrl)})`,
    "if (typeof mod.buildApp !== 'function') throw new Error('buildApp is not exported')",
    "if (typeof mod.startApiServer !== 'function') throw new Error('startApiServer is not exported')",
    "if (typeof mod.createCorsOriginChecker !== 'function') throw new Error('createCorsOriginChecker is not exported')",
    // The checker is usable straight out of the import, with nothing built.
    "const allows = mod.createCorsOriginChecker({ allowedOrigins: new Set(['https://admin.example']), mode: 'selfHosted' })",
    "await new Promise((resolve, reject) => allows('https://admin.example', (error, ok) => (error || !ok ? reject(error ?? new Error('origin refused')) : resolve(undefined))))",
    "console.log('IMPORT_CLEAN')",
  ].join('\n')

  const { stdout } = await execFileAsync(
    process.execPath,
    ['--import', 'tsx', '--input-type=module', '-e', script],
    { cwd: apiDir, env: childEnv() },
  )

  assert.match(stdout, /IMPORT_CLEAN/)
})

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

test('tasks section registers every route under its section prefix without startup rejection', async t => {
  const app = Fastify()
  t.after(async () => { await app.close() })
  registerApiErrorHandler(app)
  const deps = {
    lifecycle: createLifecycleState(),
    config: { api: {}, model: {} },
  } as unknown as RouteDeps
  registerApiRoutes(app, deps, { modelApiKey: '' }, parseEnabledApiSections('tasks'))
  await app.ready()
  assert.ok(app.hasRoute({ method: 'GET', url: '/api/v1/tasks/projects/:projectId/autonomous-drive' }))
  assert.ok(app.hasRoute({ method: 'PUT', url: '/api/v1/tasks/projects/:projectId/autonomous-drive' }))
})

test('route ownership preserves team policy and write limits across sections', () => {
  assert.equal(sectionForApiRoute('/api/v1/tasks/search'), 'projects')
  assert.equal(sectionForApiRoute('/api/v1/tasks/projects/:projectId/autonomous-drive'), 'projects')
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
