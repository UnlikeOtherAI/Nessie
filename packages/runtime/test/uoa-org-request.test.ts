import assert from 'node:assert/strict'
import test from 'node:test'
import { requestUoaOrganization, sanitizeUoaAuthorityFailure, UoaOrgRequestRejectedError,
  UoaOrgRequestUnavailableError, type UoaOrgRequestInit } from '../src/uoa-org-request.js'
import type { PinnedFetch } from '../src/url-safety.js'

const settings = { authBaseUrl: 'https://uoa.test', clientSecret: 'synthetic-client-secret',
  configUrl: 'https://nessie.test/config', sourceDomain: 'nessie.test' }
const json = (body: unknown, status = 200, headers?: HeadersInit) =>
  new Response(JSON.stringify(body), { status, headers })
const fixture = (fetchImpl: PinnedFetch) => {
  let now = 1_800_000_000_000
  const waits: number[] = []
  return {
    waits,
    advance: (ms: number) => { now += ms },
    deps: { fetchImpl, resolveHost: async () => ['93.184.216.34'], now: () => now,
      wait: async (ms: number, signal: AbortSignal) => {
        assert.equal(signal.aborted, false)
        waits.push(ms)
        now += ms
      } },
  }
}

test('a transient GET 500 recovers and the next authority read observes revocation', async () => {
  let calls = 0
  let signal: AbortSignal | undefined
  const f = fixture(async (url, init) => {
    calls += 1
    assert.equal(url.pathname, '/org/me')
    assert.equal(init.redirect, 'manual')
    assert.equal(new Headers(init.headers).get('x-uoa-subject-assertion'), 'synthetic-proof')
    if (calls === 1) signal = init.signal as AbortSignal
    if (calls === 2) assert.equal(init.signal, signal, 'retry shares the original absolute transport deadline')
    return calls === 1 ? json({ code: 'CONFIG_FETCH_FAILED' }, 500)
      : calls === 2 ? json({ org: { teams: ['selected-team'] } }) : json({ code: 'SUBJECT_REVOKED' }, 403)
  })
  const deps = { ...f.deps, subjectAssertion: 'synthetic-proof' }
  assert.deepEqual(await requestUoaOrganization(settings, '/org/me', { method: 'GET' }, deps),
    { org: { teams: ['selected-team'] } })
  await assert.rejects(requestUoaOrganization(settings, '/org/me', { method: 'GET' }, deps),
    (error: unknown) => error instanceof UoaOrgRequestRejectedError && error.statusCode === 403)
  assert.equal(calls, 3)
  assert.deepEqual(f.waits, [100])
})

test('GET attempts are bounded and retain only sanitized final upstream facts', async () => {
  let calls = 0
  const f = fixture(async () => {
    calls += 1
    return json({ code: 'CONFIG_FETCH_FAILED', message: 'private body', token: 'private-token' }, 500,
      { 'x-private-header': 'private-header' })
  })
  await assert.rejects(requestUoaOrganization(settings, '/org/me', { method: 'GET' }, f.deps), (error: unknown) => {
    assert.ok(error instanceof UoaOrgRequestUnavailableError)
    assert.deepEqual(error.authorityFailure, { kind: 'http', statusCode: 500, publicCode: 'CONFIG_FETCH_FAILED' })
    assert.equal(JSON.stringify(error).includes('private'), false)
    return true
  })
  assert.equal(calls, 3)
  assert.deepEqual(f.waits, [100, 200])
})

for (const retryAfter of ['2', 'Fri, 15 Jan 2027 08:00:02 GMT']) {
  test(`Retry-After ${retryAfter} paces a recoverable read inside its original deadline`, async () => {
    let calls = 0
    const f = fixture(async () => ++calls === 1 ? json({}, 429, { 'retry-after': retryAfter }) : json({ ok: true }))
    // Use the exact parsed HTTP date for the date-header fixture.
    if (retryAfter !== '2') f.advance(Date.parse(retryAfter) - 2_000 - f.deps.now())
    assert.deepEqual(await requestUoaOrganization(settings, '/org/me', { method: 'GET' }, f.deps), { ok: true })
    assert.deepEqual(f.waits, [2_000])
    assert.equal(calls, 2)
  })
}

test('Retry-After beyond the budget starts neither a wait nor another attempt', async () => {
  let calls = 0
  const f = fixture(async () => { calls += 1; return json({}, 503, { 'retry-after': '11' }) })
  await assert.rejects(requestUoaOrganization(settings, '/org/me', { method: 'GET' }, f.deps),
    (error: unknown) => error instanceof UoaOrgRequestUnavailableError && error.authorityFailure?.statusCode === 503)
  assert.equal(calls, 1)
  assert.deepEqual(f.waits, [])
})

test('a consumed deadline cannot restart the request budget', async () => {
  let calls = 0
  const f = fixture(async () => {
    calls += 1
    f.advance(10_000)
    return json({}, 500)
  })
  await assert.rejects(requestUoaOrganization(settings, '/org/me', { method: 'GET' }, f.deps),
    (error: unknown) => error instanceof UoaOrgRequestUnavailableError && error.authorityFailure?.kind === 'deadline')
  assert.equal(calls, 1)
  assert.deepEqual(f.waits, [])
})

for (const boundary of ['transport', 'response-body'] as const) {
  test(`the original abort deadline bounds a pending ${boundary}`, async t => {
    const controller = new AbortController()
    t.mock.method(AbortSignal, 'timeout', () => controller.signal)
    let reached!: () => void
    const pending = new Promise<void>(resolve => { reached = resolve })
    let calls = 0
    const f = fixture(async () => {
      calls += 1
      if (boundary === 'transport') return new Promise<Response>(() => { reached() })
      return Object.assign(new Response(), { text: () => new Promise<string>(() => { reached() }) })
    })
    const result = requestUoaOrganization(settings, '/org/me', { method: 'GET' }, f.deps)
    await pending
    controller.abort()
    await assert.rejects(result, (error: unknown) => error instanceof UoaOrgRequestUnavailableError
      && error.authorityFailure?.kind === 'deadline')
    assert.equal(calls, 1)
    assert.deepEqual(f.waits, [])
  })
}

test('an earlier caller deadline bounds retry pacing and already-expired calls never dial', async () => {
  let calls = 0
  const f = fixture(async () => { calls += 1; return json({}, 503) })
  await assert.rejects(requestUoaOrganization(settings, '/org/me',
    { method: 'GET', deadlineAt: f.deps.now() + 50 }, f.deps), UoaOrgRequestUnavailableError)
  assert.equal(calls, 1)
  await assert.rejects(requestUoaOrganization(settings, '/org/me',
    { method: 'GET', deadlineAt: f.deps.now() }, f.deps), UoaOrgRequestUnavailableError)
  assert.equal(calls, 1)
  assert.deepEqual(f.waits, [])
})

for (const [status, code] of [[401, 'INVALID_TOKEN'], [403, 'SUBJECT_REVOKED'],
  [403, 'SSO_TEAM_REAUTH_REQUIRED'], [403, 'ACCESS_DENIED'], [400, 'SUBJECT_ASSERTION_INVALID'],
  [400, 'SSO_TEAM_REAUTH_REQUIRED'], [400, 'CONFIG_FETCH_FAILED'], [400, 'unknown-private-code']] as const) {
  test(`${status} ${code} never retries or replaces the original protocol classification`, async () => {
    let calls = 0
    const f = fixture(async () => { calls += 1; return json({ code }, status) })
    await assert.rejects(requestUoaOrganization(settings, '/org/me', { method: 'GET' }, f.deps), (error: unknown) => {
      assert.ok(error instanceof UoaOrgRequestRejectedError)
      assert.equal(error.statusCode, status)
      assert.equal(error.upstreamCode, code)
      assert.equal(error.authorityFailure.publicCode, code === 'unknown-private-code' ? undefined : code)
      return true
    })
    assert.equal(calls, 1)
    assert.deepEqual(f.waits, [])
  })
}

test('an explicit assurance refusal code does not retry even behind a transient HTTP status', async () => {
  let calls = 0
  const f = fixture(async () => { calls += 1; return json({ code: 'SSO_TEAM_REAUTH_REQUIRED' }, 500) })
  await assert.rejects(requestUoaOrganization(settings, '/org/me', { method: 'GET' }, f.deps), (error: unknown) => {
    assert.ok(error instanceof UoaOrgRequestUnavailableError)
    assert.deepEqual(error.authorityFailure, { kind: 'http', statusCode: 500, publicCode: 'SSO_TEAM_REAUTH_REQUIRED' })
    return true
  })
  assert.equal(calls, 1)
  assert.deepEqual(f.waits, [])
})

for (const method of ['POST', 'PUT', 'DELETE'] as UoaOrgRequestInit['method'][]) {
  for (const path of ['/org/assurance/validate', '/auth/token']) {
    test(`${method} ${path} is never retried after a transient response or lost transport`, async () => {
      for (const fail of [() => json({}, 500), () => { throw Object.assign(new Error('private failure'),
        { cause: { code: 'ECONNRESET' } }) }]) {
        let calls = 0
        const f = fixture(async () => { calls += 1; return fail() })
        await assert.rejects(requestUoaOrganization(settings, path, { method, body: {} }, f.deps),
          UoaOrgRequestUnavailableError)
        assert.equal(calls, 1)
        assert.deepEqual(f.waits, [])
      }
    })
  }
}

test('only explicitly transient transport errors retry; generic auth and URL errors do not', async () => {
  for (const [error, expectedCalls] of [
    [Object.assign(new Error('private failure'), { cause: { code: 'ECONNRESET' } }), 3],
    [new TypeError('generic fetch failure'), 1], [Object.assign(new Error('denied'), { code: 'INVALID_TOKEN' }), 1],
  ] as const) {
    let calls = 0
    const f = fixture(async () => { calls += 1; throw error })
    await assert.rejects(requestUoaOrganization(settings, '/org/me', { method: 'GET' }, f.deps),
      (failure: unknown) => failure instanceof UoaOrgRequestUnavailableError
        && failure.authorityFailure?.kind === 'transport')
    assert.equal(calls, expectedCalls)
  }
})

test('malformed successful bodies do not trigger recovery or retain upstream data', async () => {
  let calls = 0
  const f = fixture(async () => { calls += 1; return new Response('private-invalid-json') })
  await assert.rejects(requestUoaOrganization(settings, '/org/me', { method: 'GET' }, f.deps), (error: unknown) => {
    assert.ok(error instanceof UoaOrgRequestUnavailableError)
    assert.deepEqual(error.authorityFailure, { kind: 'malformed_response', statusCode: 200 })
    assert.equal(error.message.includes('private'), false)
    return true
  })
  assert.equal(calls, 1)
  assert.deepEqual(sanitizeUoaAuthorityFailure({ kind: 'http', statusCode: 503, publicCode: 'token-private',
    body: 'private', headers: { authorization: 'private' }, subject: 'private' }), { kind: 'http', statusCode: 503 })
})
