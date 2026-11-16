import assert from 'node:assert/strict'
import { register } from 'node:module'
import test from 'node:test'

/**
 * Server-Timing and Timing-Allow-Origin on the API (docs/deployment/request-timing.md).
 *
 * The hooks under test are the real `registerRequestTiming` and
 * `registerGlobalAuthHook`; admission is a stub that makes the calls real
 * admission makes — UOA organisation reads through the real
 * `requestUoaOrganization` and a database operation through the real observer
 * — so the spans are counted where production counts them. `@nessie/db` is
 * stubbed as in global-rate-limit-hook.test.ts: nothing here opens a database.
 */
const dbStub = [
  `export * from ${JSON.stringify(new URL('../../packages/db/src/index.ts', import.meta.url).href)}`,
  'export const getPrismaClient = () => {',
  '  throw new Error("@nessie/db is stubbed in request-timing.test.ts")',
  '}',
].join('\n')
const dbLoader = `
export async function resolve(specifier, context, nextResolve) {
  if (specifier === '@nessie/db') {
    return { shortCircuit: true, url: ${JSON.stringify(`data:text/javascript,${encodeURIComponent(dbStub)}`)} }
  }
  return nextResolve(specifier, context)
}
`
register(`data:text/javascript,${encodeURIComponent(dbLoader)}`, import.meta.url)

const { default: Fastify } = await import('fastify')
const { createDatabaseOperationObserver, requestUoaOrganization } = await import('@nessie/runtime')
const { RateLimiter } = await import('../src/services/rate-limit.js')
const { registerGlobalAuthHook } = await import('../src/lib/global-auth-hook.js')
const { registerRequestTiming } = await import('../src/lib/request-timing.js')

const uoaSettings = { authBaseUrl: 'https://uoa.test', clientSecret: 'synthetic-client-secret',
  configUrl: 'https://nessie.test/config', sourceDomain: 'nessie.test' }
const uoaTransport = {
  resolveHost: async () => ['93.184.216.34'],
  fetchImpl: async () => new Response('{}', { status: 200 }),
}
const observeDatabase = createDatabaseOperationObserver({ slowQueryMs: 0 })

const buildApp = async () => {
  const app = Fastify({ logger: false })
  registerRequestTiming(app, {
    allowedOrigins: new Set(['https://app.nessie.test']),
    mode: 'selfHosted',
    teamHostBaseDomain: 'nessie.test',
    uoaBaseUrl: 'https://uoa.test/',
  })
  registerGlobalAuthHook(app, {
    // What admission costs in production: two UOA reads and a database lookup.
    authenticateRequest: (async () => {
      await requestUoaOrganization(uoaSettings, '/org/me', { method: 'GET' }, uoaTransport)
      await requestUoaOrganization(uoaSettings, '/org/assurance/validate', { method: 'POST', body: {} },
        uoaTransport)
      observeDatabase({ model: 'User', operation: 'findUnique', durationMs: 4 })
      return true
    }) as never,
    // The public route takes the floor bucket; its store always answers "first hit".
    config: { api: { rateLimit: { publicRouteIp: { max: 1_000, windowMs: 60_000 } } } } as never,
    prisma: {} as never,
    rateLimiter: new RateLimiter({
      $queryRaw: async () => [{ count: 1, now_ms: 0, window_start_ms: 0 }],
      $executeRaw: async () => 0,
    } as never, { error: () => {} }),
  })
  app.get('/api/health', { config: { public: true } }, async () => ({ ok: true }))
  app.get('/api/people', async () => {
    observeDatabase({ model: 'User', operation: 'findMany', durationMs: 7 })
    return { ok: true }
  })
  // A parsed body resumes the hook chain from the request stream's `end`.
  app.post('/api/notes', async () => {
    observeDatabase({ model: 'Note', operation: 'create', durationMs: 3 })
    return { ok: true }
  })
  await app.ready()
  return app
}

const spans = (header: string | string[] | number | undefined): Map<string, string> => {
  assert.equal(typeof header, 'string')
  return new Map(String(header).split(', ').map((span) => {
    const [name, ...rest] = span.split(';')
    return [name ?? '', rest.join(';')]
  }))
}

test('an unauthenticated route still reports all five spans, with nothing spent', async () => {
  const app = await buildApp()
  const response = await app.inject({ method: 'GET', url: '/api/health' })
  const timing = spans(response.headers['server-timing'])

  assert.deepEqual([...timing.keys()], ['admission', 'uoa', 'uoa_wait', 'db', 'total'])
  assert.match(timing.get('uoa') ?? '', /^dur=0\.0;desc="0 calls"$/)
  assert.match(timing.get('db') ?? '', /^dur=0\.0;desc="0 queries"$/)
  assert.equal(response.headers['timing-allow-origin'], undefined)
  assert.match(timing.get('total') ?? '', /^dur=\d+\.\d$/)
  await app.close()
})

test('an authenticated route counts admission\'s UOA calls and every database operation', async () => {
  const app = await buildApp()
  const response = await app.inject({ method: 'GET', url: '/api/people' })
  const timing = spans(response.headers['server-timing'])

  assert.equal(response.statusCode, 200)
  assert.match(timing.get('admission') ?? '', /^dur=\d+\.\d$/)
  assert.match(timing.get('uoa') ?? '', /;desc="2 calls"$/)
  assert.match(timing.get('db') ?? '', /^dur=11\.0;desc="2 queries"$/)
  await app.close()
})

test('a request with a parsed body keeps its timing through the handler', async () => {
  const app = await buildApp()
  const response = await app.inject({ method: 'POST', url: '/api/notes',
    headers: { 'content-type': 'application/json' }, payload: JSON.stringify({ text: 'hello' }) })
  const timing = spans(response.headers['server-timing'])

  assert.match(timing.get('uoa') ?? '', /;desc="2 calls"$/)
  assert.match(timing.get('db') ?? '', /^dur=7\.0;desc="2 queries"$/)
  await app.close()
})

test('Timing-Allow-Origin is granted only to an origin CORS trusts', async () => {
  const app = await buildApp()
  const allowedFor = async (origin?: string) => (await app.inject({ method: 'GET', url: '/api/health',
    headers: origin ? { origin } : {} })).headers['timing-allow-origin']

  assert.equal(await allowedFor('https://app.nessie.test'), 'https://app.nessie.test')
  assert.equal(await allowedFor('https://acme.nessie.test'), 'https://acme.nessie.test')
  assert.equal(await allowedFor('https://evil-nessie.test'), undefined)
  assert.equal(await allowedFor('https://evil.example'), undefined)
  assert.equal(await allowedFor(), undefined)
  await app.close()
})


test('explicit admission returns its result and records timing on success and failure', async () => {
  const { createRequestTiming, runWithRequestTiming } = await import('@nessie/runtime')
  const { timeAdmission } = await import('../src/lib/request-timing.js')
  const timing = createRequestTiming({ uoaOrigin: null, route: '/api/shell/boot', method: 'GET' })
  const result = { admitted: true }
  assert.equal(await runWithRequestTiming(timing, () => timeAdmission(async () => result)), result)
  const failure = new Error('Fixture admission failure')
  await assert.rejects(runWithRequestTiming(timing, () => timeAdmission(async () => { throw failure })), failure)
  assert.equal(timing.admission.count, 2)
})
