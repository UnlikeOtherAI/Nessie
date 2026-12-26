import assert from 'node:assert/strict'
import { register } from 'node:module'
import test from 'node:test'

/**
 * The API-wide rate-limit hook (2026-09-05 review, FO3-3 / FO3-6 / FO3-7).
 *
 * Three things are pinned here, each of which was false before:
 *  - every route declaring `config.public` is limited, without the route
 *    naming a bucket, so coverage is a property of being public rather than of
 *    somebody remembering;
 *  - a route the table names is limited on that bucket, not the public floor;
 *  - the check runs at `onRequest`, so a rejected request is never body-parsed.
 *
 * The store is faked, the limiter under test is the real `RateLimiter`, and
 * the hook under test is the real `registerGlobalAuthHook`. The fake is also
 * the database's clock, and that clock stands still — see `STORE_NOW_MS`.
 */

// Use the real package export surface by file URL so transitive consumers do
// not require another hand-maintained list of named exports. Prisma connects
// lazily; the explicit overrides below isolate database and queue effects.
// Rate-limit SQL and scope predicates remain the canonical implementations.
const dbStub = [
  `export * from ${JSON.stringify(new URL('../../packages/db/src/index.ts', import.meta.url).href)}`,
  'export const disconnectPrismaClient = async () => {}',
  'export const getPrismaClient = () => {',
  '  throw new Error("@nessie/db is stubbed in global-rate-limit-hook.test.ts")',
  '}',
  'export const writeAuditEntry = async () => {}',
  'export const enqueueQueueJob = async () => {}',
  'export const enqueueRunExecution = async () => { throw new Error("Unexpected run dispatch in route gate test") }',
  'export const buildVisibleAgentWhere = () => {',
  '  throw new Error("agent visibility is not used here")',
  '}',
  'export const agentInSelectedTeamWhere = () => ({})',
  'export const agentWorkingInTeamWhere = () => ({})',
  'export const buildAgentVisibilityWhere = () => {',
  '  throw new Error("agent visibility is not used here")',
  '}',
  'export const visibleKnowledgeSpaceWhere = () => {',
  '  throw new Error("knowledge-space visibility is not used here")',
  '}',
  'export const listVisibleAgentIdsForUser = async () => {',
  '  throw new Error("agent visibility is not used here")',
  '}',
  'export const writeAuditEntryInTransaction = async () => {}',
  'export const claimTaskEmbeddingInTransaction = async () => {}',
  'export const withSweepLock = async (_db, _name, fn) => ({ ran: true, result: await fn() })',
].join('\n')
const dbStubUrl = `data:text/javascript,${encodeURIComponent(dbStub)}`
const dbLoader = `
export async function resolve(specifier, context, nextResolve) {
  if (specifier === '@nessie/db') {
    return { shortCircuit: true, url: ${JSON.stringify(dbStubUrl)} }
  }
  return nextResolve(specifier, context)
}
`
register(`data:text/javascript,${encodeURIComponent(dbLoader)}`, import.meta.url)

/**
 * What the fake store's `NOW()` answers: 1 ms before a 60 s window rolls,
 * frozen for the life of every test. The fake used to read the wall clock,
 * and on 2026-09-29 at 08:35:00.000Z (CI run 36543161177, "Test api 1/3") a
 * test's third request opened a fresh window and was allowed — 200 where 429
 * was asserted. A frozen clock puts every request of a test in one window
 * whatever the wall clock does, and the worst instant it can stand at makes
 * Retry-After exactly the one second left in that window.
 */
const STORE_NOW_MS = Date.UTC(2026, 8, 29, 8, 35) - 1

class FakeRateLimitStore {
  readonly rows = new Map<string, number>()
  readonly buckets: string[] = []
  /** The database's clock. Frozen: the statement floors the window from it. */
  readonly nowMs = STORE_NOW_MS

  readonly prisma = {
    $queryRaw: async (
      strings: TemplateStringsArray,
      ...values: unknown[]
    ): Promise<Array<{ count: number; window_start_ms: number; now_ms: number }>> => {
      assert.ok(strings.join('?').includes('INSERT INTO "rate_limit_buckets"'))
      // Positional args: clock override (null → the store's own clock, because
      // the statement floors the window from the DATABASE's NOW()), windowMs,
      // id, bucket, keyHash.
      const nowMs = (values[0] as number | null) ?? this.nowMs
      const windowStartMs = Math.floor(nowMs / Number(values[1])) * Number(values[1])
      const bucket = String(values[3])
      this.buckets.push(bucket)
      const key = `${bucket}|${String(values[4])}|${windowStartMs}`
      const count = (this.rows.get(key) ?? 0) + 1
      this.rows.set(key, count)
      return [{ count, now_ms: nowMs, window_start_ms: windowStartMs }]
    },
    $executeRaw: async (): Promise<number> => 0,
  }
}

const { default: Fastify } = await import('fastify')
const { RateLimiter } = await import('../src/services/rate-limit.js')
const { canonicalizeIpIdentity } = await import('../src/services/rate-limit-identity.js')
const { getAuthorizationToken } = await import('../src/services/request-admission.js')
const { registerGlobalAuthHook } = await import('../src/lib/global-auth-hook.js')

const noopLogger = { error: () => {} }

const buildApp = async (input: {
  store: FakeRateLimitStore
  publicRouteMax?: number
  threadMessageMax?: number
}) => {
  const app = Fastify({ logger: false })
  const parsedBodies: string[] = []
  // Replace Fastify's built-in JSON parser so this fixture can observe when
  // the body is parsed at all; an exact-match built-in otherwise wins over a
  // regexp parser.
  app.removeContentTypeParser('application/json')
  app.addContentTypeParser(
    /^application\/([a-z0-9.+-]+\+)?json($|;)/i,
    { parseAs: 'buffer' },
    (_request, body, done) => {
      parsedBodies.push(body.toString('utf8'))
      done(null, JSON.parse(body.toString('utf8')))
    },
  )

  const config = {
    api: {
      rateLimit: {
        publicRouteIp: { max: input.publicRouteMax ?? 2, windowMs: 60_000 },
        threadMessageIp: { max: input.threadMessageMax ?? 1, windowMs: 60_000 },
        authMeIp: { max: 50, windowMs: 60_000 },
      },
    },
  }
  const rateLimiter = new RateLimiter(input.store.prisma as never, noopLogger)
  registerGlobalAuthHook(app, {
    authenticateRequest: (async () => null) as never,
    config: config as never,
    prisma: {} as never,
    rateLimiter,
  })

  // A public route the table says nothing about: it gets the floor.
  app.post('/api/comms/webhooks/unknown-provider', { config: { public: true } }, async () => ({ ok: true }))
  // A public route the table names: it gets that bucket instead.
  app.post('/api/v1/messaging/threads/:threadId/messages', { config: { public: true } }, async () => ({ ok: true }))
  // Neither public nor named: no limiter is consulted at all.
  app.get('/api/health', { config: { public: true } }, async () => ({ ok: true }))

  await app.ready()
  return { app, parsedBodies, rateLimiter }
}

const post = (
  app: Awaited<ReturnType<typeof buildApp>>['app'],
  url: string,
) => app.inject({
  method: 'POST',
  url,
  headers: { 'content-type': 'application/json' },
  payload: JSON.stringify({ hello: 'world' }),
})

test('a public route nobody named a bucket for is still limited, on the floor bucket', async () => {
  const store = new FakeRateLimitStore()
  const { app } = await buildApp({ store })

  assert.equal((await post(app, '/api/comms/webhooks/unknown-provider')).statusCode, 200)
  assert.equal((await post(app, '/api/comms/webhooks/unknown-provider')).statusCode, 200)
  const limited = await post(app, '/api/comms/webhooks/unknown-provider')
  assert.equal(limited.statusCode, 429)
  assert.equal(limited.json().error.code, 'RATE_LIMITED')
  // The clock stands 1 ms before the window rolls, so the second left in it
  // is exactly the Retry-After.
  assert.equal(limited.headers['retry-after'], '1')
  assert.deepEqual([...new Set(store.buckets)], ['api.public.ip'])

  await app.close()
})

test('a route the table names counts against its own bucket, not the floor', async () => {
  const store = new FakeRateLimitStore()
  const { app } = await buildApp({ store })

  assert.equal((await post(app, '/api/v1/messaging/threads/t1/messages')).statusCode, 200)
  assert.equal((await post(app, '/api/v1/messaging/threads/t1/messages')).statusCode, 429)
  assert.deepEqual([...new Set(store.buckets)], ['api.thread_message.ip'])

  await app.close()
})

test('a rejected request is never body-parsed: the limiter runs at onRequest', async () => {
  const store = new FakeRateLimitStore()
  const { app, parsedBodies } = await buildApp({ store, threadMessageMax: 1 })

  await post(app, '/api/v1/messaging/threads/t1/messages')
  assert.equal(parsedBodies.length, 1)
  const limited = await post(app, '/api/v1/messaging/threads/t1/messages')
  assert.equal(limited.statusCode, 429)
  // Still one: the 429 was decided before the JSON parser ever saw the bytes.
  assert.equal(parsedBodies.length, 1)

  await app.close()
})

test('a route with no bucket and no public flag consults no limiter', async () => {
  const store = new FakeRateLimitStore()
  const app = Fastify({ logger: false })
  const rateLimiter = new RateLimiter(store.prisma as never, noopLogger)
  registerGlobalAuthHook(app, {
    authenticateRequest: (async () => null) as never,
    config: { api: { rateLimit: {} } } as never,
    prisma: {} as never,
    rateLimiter,
  })
  app.get('/api/v1/integrations/dashboards', async () => ({ ok: true }))
  await app.ready()

  for (let index = 0; index < 5; index += 1) {
    await app.inject({ method: 'GET', url: '/api/v1/integrations/dashboards' })
  }
  assert.equal(rateLimiter.snapshot().checks, 0)

  await app.close()
})

test('global auth hook halts downstream handlers on refusal and restricts query tokens to WS routes', async () => {
  const store = new FakeRateLimitStore()
  const app = Fastify({ logger: false })
  const rateLimiter = new RateLimiter(store.prisma as never, noopLogger)
  let handlerRan = 0
  let seenToken: string | null = null
  registerGlobalAuthHook(app, {
    authenticateRequest: (async (
      req: Parameters<typeof getAuthorizationToken>[0],
      reply: { code: (c: number) => { send: (b: unknown) => unknown } },
    ) => {
      seenToken = getAuthorizationToken(req)
      if (seenToken === 'ok-ws') return { claims: { sub: 'u1' } }
      reply.code(401).send({ error: { code: 'UNAUTHORIZED', message: 'Denied' } })
      return null
    }) as never,
    config: { api: { rateLimit: {} } } as never,
    prisma: {} as never,
    rateLimiter,
  })
  app.get('/api/v1/protected-check', async () => {
    handlerRan += 1
    return { ok: true }
  })
  app.get('/api/v1/messaging/activity', async () => {
    handlerRan += 1
    return { ok: true }
  })
  await app.ready()

  // Query token is ignored on ordinary REST routes (even with Upgrade: websocket) and refusal stops the handler.
  const denied = await app.inject({
    method: 'GET',
    url: '/api/v1/protected-check?token=ok-ws',
    headers: { upgrade: 'websocket' },
  })
  assert.equal(denied.statusCode, 401)
  assert.equal(handlerRan, 0)
  assert.equal(seenToken, null)

  // Plain HTTP GET to an allowlisted WS path also ignores ?token=.
  const deniedNonUpgrade = await app.inject({ method: 'GET', url: '/api/v1/messaging/activity?token=ok-ws' })
  assert.equal(deniedNonUpgrade.statusCode, 401)
  assert.equal(handlerRan, 0)
  assert.equal(seenToken, null)

  // Explicit WebSocket upgrade on an allowlisted route still honors ?token=.
  const wsAllowed = await app.inject({
    method: 'GET',
    url: '/api/v1/messaging/activity?token=ok-ws',
    headers: { upgrade: 'websocket' },
  })
  assert.equal(wsAllowed.statusCode, 200)
  assert.equal(handlerRan, 1)
  assert.equal(seenToken, 'ok-ws')

  await app.close()
})

test('canonicalizeIpIdentity normalizes IPv4-mapped IPv6 and keeps ::1 distinct', () => {
  assert.equal(canonicalizeIpIdentity('::ffff:203.0.113.9'), '203.0.113.9')
  assert.equal(canonicalizeIpIdentity('0:0:0:0:0:ffff:cb00:7109'), '203.0.113.9')
  assert.equal(canonicalizeIpIdentity('::1'), '::1')
  assert.notEqual(canonicalizeIpIdentity('::1'), canonicalizeIpIdentity('::ffff:127.0.0.1'))
})
