import assert from 'node:assert/strict'
import { once } from 'node:events'
import { beforeEach, test } from 'node:test'

import websocket from '@fastify/websocket'
import {
  initNodeErrorReporting,
  resetNodeErrorReportingForTest,
} from '@nessie/error-reporting/node'
import Fastify from 'fastify'
import { z } from 'zod'

import { createLifecycleState, runShutdown } from '../src/lifecycle.js'
import { registerApiErrorHandler } from '../src/lib/error-handler.js'
import { registerActivityRoutes } from '../src/routes/activity.js'
import { registerCommsWebhookRoutes } from '../src/routes/comms-webhooks.js'
import type { RouteDeps } from '../src/routes/types.js'
import { runRefreshCredentialSweep } from '../src/services/api-maintenance.js'

type ReportEvent = Parameters<NonNullable<Parameters<typeof initNodeErrorReporting>[0]['onEvent']>>[0]

const events: ReportEvent[] = []
const secret = 'private-bearer-fixture'
const email = 'fixture@example.com'
const requestData = 'private-request-fixture'
const fail = async (): Promise<never> => {
  const error = new TypeError(`Bearer ${secret} for ${email} at C:\\Users\\PrivateFixture\\vault.key`)
  // Use a portable frame to exercise the sanitizer on Windows and POSIX.
  error.stack = `${error.name}: ${error.message}\n    at fail (/Users/PrivateFixture/api/src/fault.ts:12:8)`
  throw error
}

beforeEach(() => {
  resetNodeErrorReportingForTest()
  events.length = 0
  initNodeErrorReporting({
    dsn: undefined,
    component: 'api',
    surface: 'api',
    onEvent: (event) => events.push(event),
  })
})

const assertSanitized = (event: ReportEvent | undefined): void => {
  assert.ok(event)
  const serialized = JSON.stringify(event)
  for (const value of [secret, email, requestData, 'PrivateFixture', 'vault.key']) {
    assert.ok(!serialized.includes(value), `event exposed fixture value: ${value}`)
  }
  assert.equal(event.request, undefined)
  assert.equal(event.user, undefined)
  assert.equal(event.exception?.values?.[0]?.type, 'TypeError')
  assert.equal(event.exception?.values?.[0]?.stacktrace?.frames?.[0]?.filename, 'api/src/fault.ts')
}

test('captures an unexpected HTTP exception once with the registered route template', async (t) => {
  const app = Fastify()
  t.after(() => app.close())
  registerApiErrorHandler(app)
  app.post('/api/example/:id', fail)
  app.post('/api/other/:id', fail)

  const response = await app.inject({
    method: 'POST',
    url: `/api/example/${requestData}?token=${secret}`,
    payload: { email },
    headers: { authorization: `Bearer ${secret}` },
  })

  assert.equal(response.statusCode, 500)
  assert.equal(events.length, 1)
  assert.equal(events[0]?.tags?.['phase'], 'http_error_handler')
  assert.equal(events[0]?.tags?.['route_template'], '/api/example/:id')
  assert.equal(events[0]?.tags?.['status_code'], '500')
  assertSanitized(events[0])

  await app.inject({ method: 'POST', url: '/api/other/record' })
  assert.equal(events.length, 2)
  assert.equal(events[1]?.tags?.['route_template'], '/api/other/:id')
})

test('captures an explicit 5xx and excludes aborts, validation, auth, rate limits and quota', async (t) => {
  const app = Fastify()
  t.after(() => app.close())
  registerApiErrorHandler(app)
  app.get('/handled', async (_request, reply) => reply.code(503).send({ secret }))
  app.get('/abort', async () => { throw new DOMException(secret, 'AbortError') })
  app.get('/validation', async () => z.number().parse(secret))
  app.get('/quota', async () => { throw Object.assign(new Error(secret), { statusCode: 507 }) })
  app.get('/denied', async (_request, reply) => reply.code(403).send())
  app.get('/rate-limit', async (_request, reply) => reply.code(429).send())

  for (const [url, status] of [
    ['/abort', 500], ['/validation', 400], ['/quota', 507], ['/denied', 403], ['/rate-limit', 429],
  ] as const) {
    assert.equal((await app.inject(url)).statusCode, status)
  }
  assert.equal(events.length, 0)
  assert.equal((await app.inject('/handled')).statusCode, 503)
  assert.equal(events.length, 1)
  assert.equal(events[0]?.tags?.['phase'], 'http_response')
  assert.equal(events[0]?.tags?.['route_template'], '/handled')
  assert.ok(!JSON.stringify(events).includes(secret))
})

test('retains the webhook acknowledgement when queueing fails and emits a sanitized fault', async (t) => {
  const app = Fastify()
  t.after(() => app.close())
  registerApiErrorHandler(app)
  registerCommsWebhookRoutes(app, { prisma: { $executeRaw: fail } } as unknown as RouteDeps)

  const response = await app.inject({
    method: 'POST',
    url: `/api/comms/webhooks/google?token=${secret}`,
    payload: { email },
  })

  assert.equal(response.statusCode, 200)
  assert.deepEqual(response.json(), { ok: true })
  assert.equal(events.length, 1)
  assert.equal(events[0]?.tags?.['fault_code'], 'comms_enqueue_failed')
  assertSanitized(events[0])
})

test('captures the actual failure during a maintenance sweep', async () => {
  const lockPool = {
    connect: async () => ({ query: fail, release: () => undefined }),
  }
  await runRefreshCredentialSweep({} as RouteDeps['prisma'], lockPool)
  assert.equal(events.length, 1)
  assert.equal(events[0]?.tags?.['fault_code'], 'expired_refresh_credentials_sweep_failed')
  assertSanitized(events[0])
})

test('catches an asynchronous activity WebSocket failure and closes with 1011', async (t) => {
  const app = Fastify()
  t.after(() => app.close())
  await app.register(websocket)
  app.addHook('onRequest', async (request) => {
    request.actorContext = {
      actor: { actorId: requestData },
      tenant: { organizationId: requestData },
    } as NonNullable<typeof request.actorContext>
  })
  registerActivityRoutes(app, {
    filterAuthorizedScopes: fail,
    realtimeHub: {
      registerWsConnection: () => 'fixture',
      removeWsConnection: () => undefined,
    },
  } as unknown as RouteDeps)
  await app.ready()

  const socket = await app.injectWS(`/api/activity?token=${secret}`)
  t.after(() => socket.terminate())
  const reply = once(socket, 'message')
  socket.send('invalid JSON')
  const [message] = await reply
  assert.equal(JSON.parse(String(message)).code, 'INVALID_JSON')
  assert.equal(events.length, 0)

  const closed = once(socket, 'close')
  socket.send(JSON.stringify({ type: 'set_subscriptions', scopes: [] }))
  const [code] = await closed
  assert.equal(code, 1011)
  assert.equal(events.length, 1)
  assert.equal(events[0]?.tags?.['route_template'], '/api/activity')
  assert.equal(events[0]?.tags?.['fault_code'], 'activity_message_failed')
  assertSanitized(events[0])
})

test('reports a drain timeout before exiting nonzero', async () => {
  const lifecycle = createLifecycleState()
  const exits: number[] = []
  await runShutdown('SIGTERM', {
    app: { close: () => new Promise<void>(() => {}) } as unknown as Parameters<typeof runShutdown>[1]['app'],
    hub: { closeLiveConnections: () => undefined },
    lifecycle,
    timeoutMs: 100,
    exit: ((code: number) => { exits.push(code) }) as (code: number) => never,
    log: () => undefined,
  })
  assert.equal(lifecycle.draining, true)
  assert.deepEqual(exits, [1])
  assert.equal(events.length, 1)
  assert.equal(events[0]?.tags?.['fault_code'], 'drain_timeout')
})
