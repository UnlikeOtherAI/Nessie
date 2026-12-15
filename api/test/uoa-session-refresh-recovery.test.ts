import assert from 'node:assert/strict'
import test from 'node:test'

import { requestUoaRefreshTokens } from '../src/services/uoa-session-refresh-request.js'

const url = new URL('https://1.1.1.1/auth/token?config_url=https%3A%2F%2Fapi.example.com%2Fconfig')
const init = {
  headers: { Authorization: 'Bearer fixture-client', 'Content-Type': 'application/json' },
  body: JSON.stringify({ grant_type: 'refresh_token', refresh_token: 'fixture-predecessor' }),
}
const successor = { refresh_token: 'fixture-successor', access_token: 'fixture-access' }
const success = (): Response => new Response(JSON.stringify(successor), { status: 200 })

test('UOA cold-start renewal survives the observed 28-second delay', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  // AbortSignal.timeout uses Node internals. Put its deadline on the same
  // virtual clock as the upstream response, preserving the production budget.
  t.mock.method(AbortSignal, 'timeout', (ms: number) => {
    const deadline = new AbortController()
    setTimeout(() => deadline.abort(), ms)
    return deadline.signal
  })
  let calls = 0
  const result = await requestUoaRefreshTokens(url, init, {
    fetchImpl: async (_target, request) => {
      calls += 1
      assert.ok(request.signal)
      t.mock.timers.tick(28_000)
      request.signal.throwIfAborted()
      return success()
    },
  })
  assert.deepEqual(result.payload, successor)
  assert.equal(calls, 1)
})

test('lost rotation response immediately replays the exact upstream credential', async () => {
  const calls: Array<{ url: string; body: unknown; headers: Headers; signal: AbortSignal | null }> = []
  const result = await requestUoaRefreshTokens(url, init, {
    fetchImpl: async (target, request) => {
      calls.push({ url: String(target), body: request.body, headers: new Headers(request.headers),
        signal: request.signal ?? null })
      if (calls.length === 1) throw new Error('connection lost after upstream commit')
      return success()
    },
  })
  assert.deepEqual(result.payload, successor)
  assert.equal(calls.length, 2)
  assert.equal(calls[0].url, calls[1].url)
  assert.equal(calls[0].body, calls[1].body)
  assert.equal(calls[1].body, init.body)
  assert.deepEqual([...calls[0].headers], [...calls[1].headers])
  assert.notEqual(calls[0].signal, calls[1].signal)
})

test('a lost successful response body recovers the successor', async () => {
  let calls = 0
  const result = await requestUoaRefreshTokens(url, init, {
    fetchImpl: async () => {
      calls += 1
      if (calls === 1) {
        return new Response(new ReadableStream({
          start(controller) { controller.error(new Error('truncated token response')) },
        }), { status: 200 })
      }
      return success()
    },
  })
  assert.deepEqual(result.payload, successor)
  assert.equal(calls, 2)
})

test('an ambiguous upstream server failure retries once and releases its body', async () => {
  let canceled = false
  let calls = 0
  const result = await requestUoaRefreshTokens(url, init, {
    fetchImpl: async () => {
      calls += 1
      return calls === 1
        ? new Response(new ReadableStream({ cancel() { canceled = true } }), { status: 503 })
        : success()
    },
  })
  assert.deepEqual(result.payload, successor)
  assert.equal(calls, 2)
  assert.equal(canceled, true)
})

test('definitive refusals, rate limits and redirects never replay the credential', async () => {
  for (const status of [400, 401, 403, 409, 429, 302, 307]) {
    let calls = 0
    const result = await requestUoaRefreshTokens(url, init, {
      fetchImpl: async () => {
        calls += 1
        return new Response(JSON.stringify({ error: 'fixture-refusal' }), {
          status, headers: { Location: 'https://attacker.example/token' },
        })
      },
    })
    assert.equal(result.response.status, status)
    assert.equal(result.payload, undefined)
    assert.equal(calls, 1)
    // safeFetch cancels redirect bodies when refusing a Location; ordinary
    // error bodies remain available to the caller's definitive-error parser.
    if (status >= 400) {
      assert.deepEqual(await result.response.json(), { error: 'fixture-refusal' })
    }
  }
})

test('persistent upstream failures are bounded to two attempts', async () => {
  for (const failure of ['network', 'server']) {
    let calls = 0
    const request = requestUoaRefreshTokens(url, init, {
      fetchImpl: async () => {
        calls += 1
        if (failure === 'network') throw new Error('upstream unavailable')
        return new Response(null, { status: 503 })
      },
    })
    if (failure === 'network') await assert.rejects(request, /upstream unavailable/)
    else assert.equal((await request).response.status, 503)
    assert.equal(calls, 2)
  }
})
