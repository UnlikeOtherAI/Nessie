import assert from 'node:assert/strict'
import test from 'node:test'

import {
  createDatabaseOperationObserver,
  createRequestTiming,
  currentRequestTiming,
  describeSlowRequest,
  MAX_TRACED_UOA_CALLS,
  parseServerTiming,
  pathShape,
  runWithRequestTiming,
  type SlowDatabaseOperation,
} from '../src/request-timing.js'
import { requestUoaOrganization } from '../src/uoa-org-request.js'
import { safeFetch, type PinnedFetch } from '../src/url-safety.js'

const settings = { authBaseUrl: 'https://uoa.test', clientSecret: 'synthetic-client-secret',
  configUrl: 'https://nessie.test/config', sourceDomain: 'nessie.test' }
const transport = { resolveHost: async () => ['93.184.216.34'] }
const answer: PinnedFetch = async () => new Response(JSON.stringify({ ok: true }), { status: 200 })
const timingFor = (route = '/api/v1/messaging/channels/:id') =>
  createRequestTiming({ uoaOrigin: 'https://uoa.test', route, method: 'GET' })

test('every UOA organisation call made inside a request is counted in its uoa span', async () => {
  const timing = timingFor()
  await runWithRequestTiming(timing, async () => {
    await requestUoaOrganization(settings, '/org/me', { method: 'GET' }, { ...transport, fetchImpl: answer })
    await requestUoaOrganization(settings, '/org/assurance/validate', { method: 'POST', body: {} },
      { ...transport, fetchImpl: answer })
  })
  assert.equal(timing.uoa.count, 2)
  assert.ok(timing.uoa.durationMs >= 0)
})

test('a retried UOA read counts each attempt it sent', async () => {
  let calls = 0
  const timing = timingFor()
  await runWithRequestTiming(timing, () => requestUoaOrganization(settings, '/org/me', { method: 'GET' }, {
    ...transport,
    wait: async () => {},
    fetchImpl: async () => {
      calls += 1
      return calls === 1 ? new Response('{}', { status: 503 }) : new Response('{}', { status: 200 })
    },
  }))
  assert.equal(timing.uoa.count, 2)
})

test('a call to any other origin, or made outside a request, is not counted as uoa', async () => {
  const timing = timingFor()
  await runWithRequestTiming(timing, () => safeFetch('https://ledger.test/v1/x', {}, { ...transport,
    fetchImpl: answer }))
  assert.equal(timing.uoa.count, 0)

  await requestUoaOrganization(settings, '/org/me', { method: 'GET' }, { ...transport, fetchImpl: answer })
  assert.equal(currentRequestTiming(), undefined)
  assert.equal(timing.uoa.count, 0)
})

test('database operations sum into the request and only slow ones are logged, without arguments', async () => {
  const logged: SlowDatabaseOperation[] = []
  const observe = createDatabaseOperationObserver({ slowQueryMs: 250, log: entry => logged.push(entry) })
  const timing = timingFor('/api/v1/identity/people')
  runWithRequestTiming(timing, () => {
    observe({ model: 'User', operation: 'findMany', durationMs: 12 })
    observe({ model: undefined, operation: '$queryRaw', durationMs: 300.4 })
  })
  assert.equal(timing.db.count, 2)
  assert.equal(Math.round(timing.db.durationMs), 312)
  assert.deepEqual(logged, [
    { model: null, operation: '$queryRaw', durationMs: 300, route: '/api/v1/identity/people', method: 'GET' },
  ])

  // Outside a request the log still fires, with no route; nothing sums anywhere.
  observe({ model: 'Message', operation: 'count', durationMs: 900 })
  assert.deepEqual(logged.at(-1), { model: 'Message', operation: 'count', durationMs: 900, route: null,
    method: null })
})

test('a zero threshold turns the slow-query log off', () => {
  const logged: SlowDatabaseOperation[] = []
  const observe = createDatabaseOperationObserver({ slowQueryMs: 0, log: entry => logged.push(entry) })
  observe({ model: 'User', operation: 'findMany', durationMs: 5_000 })
  assert.deepEqual(logged, [])
})

test('each UOA call is traced by path shape, offset, status and what UOA said of itself', async () => {
  const timing = timingFor('/api/auth/session')
  const timed: PinnedFetch = async () => new Response('{}', { status: 200,
    headers: { 'server-timing': 'queue;dur=812.5, total;dur=1040.2' } })
  await runWithRequestTiming(timing, async () => {
    await requestUoaOrganization(settings, '/org/me', { method: 'GET' }, { ...transport, fetchImpl: timed })
    await requestUoaOrganization(settings,
      '/org/organisations/cmrtit7kv0000z7ljby7lcd8z/teams/5f0c2a1e-7b1d-4c55-9d0e-1a2b3c4d5e6f/members',
      { method: 'GET' }, { ...transport, fetchImpl: answer })
  })
  const [me, members] = timing.uoaCalls
  assert.equal(timing.uoaCalls.length, 2)
  assert.equal(me?.path, '/org/me')
  assert.equal(me?.status, 200)
  assert.deepEqual(me?.upstream, { queue: 812.5, total: 1040.2 })
  assert.ok((me?.atMs ?? -1) >= 0 && (members?.atMs ?? -1) >= (me?.atMs ?? 0))
  assert.equal(members?.path, '/org/organisations/:id/teams/:id/members')
  assert.equal(members?.upstream, undefined)
  // The query string carries the product's domain and config URL; none of it is kept.
  assert.ok(!JSON.stringify(timing.uoaCalls).includes('nessie.test'))
})

test('a call that never got an answer is traced without a status', async () => {
  const timing = timingFor()
  await runWithRequestTiming(timing, () => safeFetch('https://uoa.test/org/me?domain=nessie.test', {}, {
    ...transport, fetchImpl: async () => { throw new TypeError('socket reset') },
  })).catch(() => undefined)
  assert.equal(timing.uoa.count, 1)
  assert.deepEqual(Object.keys(timing.uoaCalls[0] ?? {}).sort(), ['atMs', 'durationMs', 'path'])
})

test('the trace stops at its cap while the uoa total keeps counting', async () => {
  const timing = timingFor()
  await runWithRequestTiming(timing, async () => {
    for (let call = 0; call < MAX_TRACED_UOA_CALLS + 6; call += 1) {
      await safeFetch('https://uoa.test/org/me', {}, { ...transport, fetchImpl: answer })
    }
  })
  assert.equal(timing.uoa.count, MAX_TRACED_UOA_CALLS + 6)
  assert.equal(timing.uoaCalls.length, MAX_TRACED_UOA_CALLS)
})

test('a path shape names an endpoint, never a record', () => {
  assert.equal(pathShape('/org/me'), '/org/me')
  assert.equal(pathShape('/domain/users/cmwjlsp0t06dks601nfvr2s8y/avatar'), '/domain/users/:id/avatar')
  assert.equal(pathShape('/billing/v1/ledger/reservations/42/settle'), '/billing/v1/ledger/reservations/:id/settle')
  assert.equal(pathShape('/teams/5F0C2A1E-7B1D-4C55-9D0E-1A2B3C4D5E6F'), '/teams/:id')
  assert.equal(pathShape('/x/AbCdEfGhIjKlMnOpQrStUvWx'), '/x/:id')
})

test('only named millisecond spans are read from an upstream Server-Timing', () => {
  assert.deepEqual(parseServerTiming('queue;dur=3, total;dur=140.25'), { queue: 3, total: 140.25 })
  assert.deepEqual(parseServerTiming('cache;desc="hit", db;dur=12;desc="4 queries"'), { db: 12 })
  assert.equal(parseServerTiming('miss, cache;desc=x'), undefined)
  assert.equal(parseServerTiming(null), undefined)
})

test('a slow request is described by its UOA calls and its costliest database operations', async () => {
  const observe = createDatabaseOperationObserver({ slowQueryMs: 0 })
  const timing = timingFor('/api/auth/session')
  await runWithRequestTiming(timing, async () => {
    for (let read = 0; read < 3; read += 1) observe({ model: 'User', operation: 'findUnique', durationMs: 4 })
    observe({ model: 'Team', operation: 'findFirst', durationMs: 30 })
    observe({ model: undefined, operation: '$queryRaw', durationMs: 2 })
    for (let other = 0; other < 9; other += 1) observe({ model: `Model${other}`, operation: 'count', durationMs: 1 })
    await safeFetch('https://uoa.test/auth/token', {}, { ...transport, fetchImpl: answer })
  })
  const entry = describeSlowRequest(timing, { status: 200, totalMs: 3043.4 })
  assert.deepEqual({ route: entry.route, method: entry.method, status: entry.status, totalMs: entry.totalMs },
    { route: '/api/auth/session', method: 'GET', status: 200, totalMs: 3043 })
  assert.equal(entry.uoa.count, 1)
  assert.deepEqual(entry.uoa.calls.map(call => call.path), ['/auth/token'])
  assert.equal(entry.db.count, 14)
  assert.equal(entry.db.top.length, 8)
  assert.deepEqual(entry.db.top.slice(0, 3), [
    { op: 'Team.findFirst', count: 1, ms: 30 },
    { op: 'User.findUnique', count: 3, ms: 12 },
    { op: 'raw.$queryRaw', count: 1, ms: 2 },
  ])
})
