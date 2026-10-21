import assert from 'node:assert/strict'
import test from 'node:test'
import { githubRequest } from './deploy-gate-request.mjs'

const repository = 'UnlikeOtherAI/Nessie'
const mainSha = '2'.repeat(40)

const requestPath = `/repos/${repository}/branches/main`
const requestFixture = (fetchImpl) => {
  const pauses = []
  const signals = []
  const controllers = []
  const options = {
    token: 'synthetic-gate-token', fetchImpl,
    sleep: async (ms) => { pauses.push(ms) },
    timeoutSignal: (ms) => {
      assert.equal(ms, 10_000)
      const controller = new AbortController()
      controllers.push(controller)
      const { signal } = controller
      signals.push(signal)
      return signal
    },
  }
  return { options, pauses, signals, controllers }
}

test('metadata timeouts retry with fresh deadlines and return only a real response', async () => {
  let calls = 0
  const fixture = requestFixture(async (url, options) => {
    calls += 1
    assert.equal(url, `https://api.github.com${requestPath}`)
    assert.equal(options.headers.Authorization, 'Bearer synthetic-gate-token')
    if (calls < 3) throw new DOMException('synthetic timeout', 'TimeoutError')
    return { ok: true, json: async () => ({ commit: { sha: mainSha } }) }
  })
  fixture.options.api = 'https://api.github.com'
  assert.deepEqual(await githubRequest(requestPath, fixture.options), { commit: { sha: mainSha } })
  assert.deepEqual(fixture.pauses, [250, 500])
  assert.equal(new Set(fixture.signals).size, 3)
})

test('exhausted metadata deadlines reject with endpoint and bounded attempt diagnostics', async () => {
  const fixture = requestFixture(async () => { throw new DOMException('synthetic timeout', 'TimeoutError') })
  await assert.rejects(githubRequest(requestPath, fixture.options), {
    message: `GitHub API GET ${requestPath} timed out after 3 attempts (10000 ms each)`,
  })
  assert.equal(fixture.signals.length, 3)
  assert.deepEqual(fixture.pauses, [250, 500])
})

test('body AbortError retries only after its owning deadline signal aborts', async () => {
  let calls = 0
  const fixture = requestFixture(async (_url, { signal }) => ({
    ok: true,
    json: async () => {
      calls += 1
      if (calls === 1) {
        assert.equal(signal, fixture.controllers[0].signal)
        fixture.controllers[0].abort(new DOMException('synthetic deadline', 'TimeoutError'))
        throw new DOMException('synthetic body abort', 'AbortError')
      }
      return { workflow_runs: [] }
    },
  }))
  assert.deepEqual(await githubRequest(requestPath, fixture.options), { workflow_runs: [] })
  assert.deepEqual(fixture.pauses, [250])
  assert.equal(fixture.signals.length, 2)
  assert.notEqual(fixture.signals[0], fixture.signals[1])
})

test('a body cancellation or an unrelated deadline never authorizes retry', async () => {
  for (const kind of ['cancellation', 'unrelated-deadline', 'unaborted']) {
    const fixture = requestFixture(async () => ({
      ok: true,
      json: async () => {
        if (kind === 'cancellation') {
          fixture.controllers[0].abort(new DOMException('synthetic cancellation', 'AbortError'))
        } else if (kind === 'unrelated-deadline') {
          const other = new AbortController()
          other.abort(new DOMException('other request deadline', 'TimeoutError'))
          assert.equal(other.signal.aborted, true)
        }
        throw new DOMException('synthetic body abort', 'AbortError')
      },
    }))
    await assert.rejects(githubRequest(requestPath, fixture.options), { name: 'AbortError' })
    assert.equal(fixture.signals.length, 1)
    assert.deepEqual(fixture.pauses, [])
  }
})

test('an owning deadline does not turn a JSON syntax error into a retry', async () => {
  const fixture = requestFixture(async () => ({
    ok: true,
    json: async () => {
      fixture.controllers[0].abort(new DOMException('synthetic deadline', 'TimeoutError'))
      throw new SyntaxError('synthetic malformed JSON')
    },
  }))
  await assert.rejects(githubRequest(requestPath, fixture.options), SyntaxError)
  assert.equal(fixture.signals.length, 1)
  assert.deepEqual(fixture.pauses, [])
})

test('HTTP denial, malformed metadata and other transport errors do not retry', async () => {
  for (const fetchImpl of [
    async () => ({ ok: false, status: 403 }),
    async () => ({ ok: false, status: 500 }),
    async () => ({ ok: true, json: async () => { throw new SyntaxError('synthetic malformed JSON') } }),
    async () => { throw new TypeError('synthetic transport failure') },
    async () => { throw new DOMException('synthetic cancellation', 'AbortError') },
  ]) {
    const fixture = requestFixture(fetchImpl)
    await assert.rejects(githubRequest(requestPath, fixture.options))
    assert.equal(fixture.signals.length, 1)
    assert.deepEqual(fixture.pauses, [])
  }
})

test('missing gate credentials reject before attempting metadata reads', async () => {
  const fixture = requestFixture(async () => { assert.fail('must not fetch without a token') })
  await assert.rejects(githubRequest(requestPath, { ...fixture.options, token: '' }), /GITHUB_TOKEN is required/)
  assert.equal(fixture.signals.length, 0)
  assert.deepEqual(fixture.pauses, [])
})
