import assert from 'node:assert/strict'
import test from 'node:test'
import {
  initNodeErrorReporting,
  resetNodeErrorReportingForTest,
  type NodeErrorReportingOptions,
} from '@nessie/error-reporting/node'
import type { PushResult } from '@nessie/push'
import { buildGatewayApp } from '../src/app.js'
import type { GatewayConfig } from '../src/types.js'

type FaultEvent = Parameters<NonNullable<NodeErrorReportingOptions['onEvent']>>[0]
const config: GatewayConfig = {
  apiKey: 'private-bearer-marker',
  host: '127.0.0.1',
  port: 0,
  fcm: { serviceAccountJson: 'private-signing-material-marker' },
}
const secrets = [
  config.apiKey, 'private-signing-material-marker', 'private-device-token-marker', 'private-payload-marker',
  'customer@example.com', 'private-provider-body-marker', 'private-query-marker',
]
const privateError = () => Object.assign(new Error(secrets.join(' ')), { code: secrets[0] })
const accepted: PushResult = { ok: true, status: 200, deadToken: false }

const fixtures = (receive?: () => Promise<PushResult>) => {
  resetNodeErrorReportingForTest()
  const events: FaultEvent[] = []
  initNodeErrorReporting({
    dsn: undefined,
    component: 'gateway',
    surface: 'gateway',
    onEvent: (event) => events.push(event),
  })
  const app = buildGatewayApp({
    config,
    logger: false,
    sender: { sendApns: async () => accepted, sendFcm: receive ?? (async () => accepted) },
  })
  const push = (count = 1) => app.inject({
    method: 'POST',
    url: '/v1/push?key=private-query-marker',
    headers: { authorization: `Bearer ${config.apiKey}` },
    payload: {
      targets: Array.from({ length: count }, () => ({ token: 'private-device-token-marker', platform: 'android' })),
      payload: { title: 'private-payload-marker', body: 'customer@example.com' },
    },
  })
  return { app, events, push }
}

const assertSafe = (events: FaultEvent[]) => {
  const captured = JSON.stringify(events)
  for (const secret of secrets) assert.ok(!captured.includes(secret), 'the event includes a private fixture value')
}

test('unexpected 5xx faults capture route templates, with private data removed', async (t) => {
  const { app, events } = fixtures()
  t.after(() => app.close())
  app.addHook('preHandler', async () => { throw Object.assign(privateError(), { statusCode: 503 }) })

  const base = await app.listen({ host: config.host, port: 0 })
  const response = await fetch(new URL('/v1/push?key=private-query-marker', base), {
    method: 'POST',
    headers: { authorization: `Bearer ${config.apiKey}` },
  })
  assert.equal(response.status, 503)
  assert.deepEqual(await response.json(), { error: 'Internal Server Error' })
  assert.equal(events.length, 1)
  assert.equal(events[0]?.tags?.route_template, '/v1/push')
  assert.equal(events[0]?.tags?.status_code, '503')
  assertSafe(events)
})

test('routine 4xx responses and failed health probes stay out of Sentry', async (t) => {
  const { app, events } = fixtures()
  t.after(() => app.close())
  app.addHook('preHandler', async (request) => {
    if (request.routeOptions.url === '/health') throw privateError()
  })

  assert.equal((await app.inject('/health')).statusCode, 500)
  assert.equal((await app.inject({ method: 'POST', url: '/v1/push', payload: {} })).statusCode, 401)
  const headers = { authorization: `Bearer ${config.apiKey}`, 'content-type': 'application/json' }
  assert.equal((await app.inject({ method: 'POST', url: '/v1/push', headers, payload: '{' })).statusCode, 400)
  assert.equal((await app.inject({ method: 'POST', url: '/v1/push', headers, payload: '{}' })).statusCode, 400)
  assert.deepEqual(events, [])
})

test('leaves credential and payload reporting to the push sender', async (t) => {
  let result: PushResult = { ok: false, deadToken: false, status: 401, failure: 'credentials' }
  const { app, events, push } = fixtures(async () => ({ ...result, error: 'private-provider-body-marker' }))
  t.after(() => app.close())
  assert.equal((await push(3)).statusCode, 200)
  result = { ok: false, deadToken: false, status: 400, failure: 'payload' }
  assert.equal((await push(2)).statusCode, 200)
  result = { ok: false, deadToken: true, status: 404, failure: 'dead_token' }
  assert.equal((await push(2)).statusCode, 200)

  assert.deepEqual(events, [])
})

test('requires three failed requests for an outage and clears the count after recovery', async (t) => {
  const outage: PushResult = { ok: false, deadToken: false, status: 503, failure: 'provider' }
  let result = outage
  const { app, events, push } = fixtures(async () => result)
  t.after(() => app.close())
  await push(10)
  await push()
  assert.equal(events.length, 0)
  result = accepted
  await push()
  result = outage
  await push()
  result = { ok: false, deadToken: true, status: 404, failure: 'dead_token' }
  await push()
  result = outage
  await push()
  assert.equal(events.length, 0)
  await push()
  await push()
  assert.deepEqual(events.map((event) => event.tags?.fault_code), ['provider_outage'])
  assertSafe(events)
})

test('tracks sustained FCM throttling separately from provider outages', async (t) => {
  const throttled: PushResult = { ok: false, deadToken: false, status: 429, failure: 'throttled' }
  const outage: PushResult = { ok: false, deadToken: false, status: 503, failure: 'provider' }
  let result = throttled
  const { app, events, push } = fixtures(async () => result)
  t.after(() => app.close())
  await push(5)
  result = outage
  await push()
  result = throttled
  await push()
  assert.equal(events.length, 0)
  await push()
  assert.deepEqual(events.map((event) => event.tags?.fault_code), ['provider_throttled'])
  result = outage
  await push()
  await push()
  assert.deepEqual(events.map((event) => event.tags?.fault_code), ['provider_throttled', 'provider_outage'])
})

test('captures unexpected sender errors once without returning their details', async (t) => {
  const { app, events, push } = fixtures(async () => { throw privateError() })
  t.after(() => app.close())
  const response = await push(3)
  assert.equal(response.statusCode, 200)
  assert.equal(response.json().results[0]?.error, 'Push sender failed')
  assert.deepEqual(events.map((event) => event.tags?.fault_code), ['unexpected_sender_error'])
  assertSafe(events)
})
