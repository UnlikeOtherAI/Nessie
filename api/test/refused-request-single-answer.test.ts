import assert from 'node:assert/strict'
import test from 'node:test'

import Fastify from 'fastify'
import { initNodeErrorReporting, resetNodeErrorReportingForTest } from '@nessie/error-reporting/node'

import { createApiResponse, isReplyAnswered, sendApiError } from '../src/lib/api.js'
import { registerApiErrorHandler } from '../src/lib/error-handler.js'
import { registerGlobalAuthHook } from '../src/lib/global-auth-hook.js'
import { createRequestAdmission, getAuthorizationToken } from '../src/services/request-admission.js'

/**
 * A refused request gets one answer.
 *
 * Every API response passes async `onSend` hooks, so Fastify's `reply.sent` is
 * still false right after admission refused. The gate then sent a second 401:
 * it replaced the refusal's own status, failed on the headers
 * (`ERR_HTTP_HEADERS_SENT`) and was reported as a 500. These run over a real
 * socket: the fault is in writing the headers.
 */

type Admit = Parameters<typeof registerGlobalAuthHook>[1]['authenticateRequest']

const start = async (t: test.TestContext, authenticateRequest: Admit) => {
  resetNodeErrorReportingForTest()
  const faults: unknown[] = []
  initNodeErrorReporting({ dsn: undefined, component: 'api', surface: 'api', onEvent: (event) => faults.push(event) })
  const statuses: number[] = []
  const app = Fastify()
  registerApiErrorHandler(app)
  app.addHook('onSend', async (_request, _reply, payload) => {
    await new Promise((resolve) => setImmediate(resolve))
    return payload
  })
  app.addHook('onResponse', async (_request, reply) => { statuses.push(reply.statusCode) })
  registerGlobalAuthHook(app, {
    authenticateRequest,
    config: { api: { rateLimit: {} } } as never,
    prisma: {} as never,
    rateLimiter: {} as never,
  })
  app.route({ method: ['GET', 'POST'], url: '/mcp', handler: async () => { throw new Error('refused before this') } })
  t.after(async () => { await app.close(); resetNodeErrorReportingForTest() })
  return { app, base: await app.listen({ host: '127.0.0.1', port: 0 }), faults, statuses }
}

test('an unauthenticated request is refused once on every method and on an unknown URL', async (t) => {
  const admission = createRequestAdmission({ authSecret: 'fixture', getAuthorizationToken,
    isSessionRevokedById: async () => false, prisma: {} as never })
  const { base, faults, statuses } = await start(t, admission)
  const requests = [['GET', '/mcp'], ['HEAD', '/mcp'], ['POST', '/mcp'], ['GET', '/no-such-page']] as const
  for (const [method, path] of requests) {
    const response = await fetch(`${base}${path}`, { method })
    assert.equal(response.status, 401, `${method} ${path}`)
    const body = await response.text()
    if (method !== 'HEAD') assert.equal(JSON.parse(body).error.code, 'AUTH_REQUIRED', `${method} ${path}`)
  }
  assert.deepEqual(statuses, [401, 401, 401, 401])
  assert.deepEqual(faults, [])
})

test('a refusal keeps its own status and code', async (t) => {
  const { base, statuses } = await start(t, (async (_request, reply) => {
    if (reply) sendApiError(reply, 403, 'UOA_ACCESS_REVOKED', 'Access ended')
    return null
  }) as Admit)
  const response = await fetch(`${base}/mcp`)
  assert.equal(response.status, 403)
  assert.equal((await response.json()).error.code, 'UOA_ACCESS_REVOKED')
  assert.deepEqual(statuses, [403])
})

test('admission that answers nothing still gets the fallback refusal', async (t) => {
  const { base } = await start(t, (async () => null) as Admit)
  const response = await fetch(`${base}/mcp`)
  assert.equal(response.status, 401)
  assert.equal((await response.json()).error.code, 'UNAUTHORIZED')
})

test('a route sees that its helper refused before the bytes are written', async (t) => {
  const { app, base, faults } = await (async () => {
    const app = Fastify()
    const faults: unknown[] = []
    app.addHook('onSend', async (_request, _reply, payload) => payload)
    app.setErrorHandler((error, _request, reply) => { faults.push(error); void reply.code(500).send() })
    app.get('/helper', async (_request, reply) => {
      assert.equal(isReplyAnswered(reply), false)
      sendApiError(reply, 503, 'UOA_AUTHORIZATION_UNAVAILABLE', 'Try again')
      assert.equal(reply.sent, false, 'Fastify has not written it yet')
      return isReplyAnswered(reply) ? reply : createApiResponse([])
    })
    return { app, base: await app.listen({ host: '127.0.0.1', port: 0 }), faults }
  })()
  t.after(() => app.close())
  const response = await fetch(`${base}/helper`)
  assert.equal(response.status, 503)
  assert.equal((await response.json()).error.code, 'UOA_AUTHORIZATION_UNAVAILABLE')
  assert.deepEqual(faults, [])
})
