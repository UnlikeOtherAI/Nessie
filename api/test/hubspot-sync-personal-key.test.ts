import assert from 'node:assert/strict'
import test from 'node:test'
import { createHubSpotPersonalKeyResolver } from '../src/services/comms/hubspot-personal-key.js'
import { CustomerProviderError } from '../src/services/comms/customer-provider.js'
import { HubSpotHttpError } from '../src/services/comms/hubspot-request.js'

const payload = (expiresAtMillis = 3_600_000) => ({
  hubId: 49235508,
  oauthAccessToken: 'derived-fixture-bearer',
  expiresAtMillis,
  encodedOAuthRefreshToken: 'must-not-leave-the-exchange',
})
const json = (value: unknown) => new Response(JSON.stringify(value))
test('personal keys use the bounded JSON exchange, never a bearer header or response refresh material', async () => {
  let calls = 0
  const resolve = createHubSpotPersonalKeyResolver({
    now: () => 0,
    fetchImpl: async (url, init, policy) => {
      calls++
      assert.equal(String(url), 'https://api.hubapi.com/localdevauth/v1/auth/refresh')
      assert.equal(init?.method, 'POST')
      assert.equal(new Headers(init?.headers).get('authorization'), null)
      assert.equal(new Headers(init?.headers).get('content-type'), 'application/json')
      assert.deepEqual(JSON.parse(String(init?.body)), { encodedOAuthRefreshToken: 'personal-fixture-key' })
      assert.deepEqual(policy, { credentialsPresent: true, maxRedirects: 0 })
      assert.ok(init?.signal instanceof AbortSignal)
      return json(payload())
    },
  })
  const first = await resolve('personal-fixture-key')
  assert.deepEqual(first, { accessToken: 'derived-fixture-bearer', portalId: '49235508', expiresAt: 3_600_000 })
  assert.deepEqual(await resolve('personal-fixture-key'), first)
  assert.equal(calls, 1)
})
test('overlapping exchanges coalesce and the next use renews before expiry', async () => {
  let now = 0
  let calls = 0
  const entered = Promise.withResolvers<void>()
  const release = Promise.withResolvers<void>()
  const resolve = createHubSpotPersonalKeyResolver({
    now: () => now,
    fetchImpl: async () => {
      calls++
      entered.resolve()
      await release.promise
      return json(payload(now + 3_600_000))
    },
  })
  const first = resolve('personal-fixture-key')
  await entered.promise
  const second = resolve('personal-fixture-key')
  release.resolve()
  assert.deepEqual(await first, await second)
  assert.equal(calls, 1)
  now = 3_540_000
  await resolve('personal-fixture-key')
  assert.equal(calls, 2)
  await resolve('replacement-fixture-key')
  assert.equal(calls, 3, 'a replacement key reused a previous credential')
})
test('a refused exchange is not cached and preserves status and rate-limit delay', async () => {
  for (const status of [401, 403, 429, 500]) {
    let calls = 0
    const resolve = createHubSpotPersonalKeyResolver({ now: () => 0, fetchImpl: async () => {
      calls++
      return new Response('{}', { status, headers: { 'retry-after': '17' } })
    } })
    for (let attempt = 0; attempt < 2; attempt++) await assert.rejects(resolve('fixture-key'),
      (error: unknown) => error instanceof HubSpotHttpError && error.status === status
        && (status !== 429 || error.retryAfterSeconds === 17))
    assert.equal(calls, 2)
  }
})
test('invalid, expired and oversized exchange replies do not become usable credentials', async () => {
  for (const value of [{ ...payload(), hubId: -1 }, { ...payload(), oauthAccessToken: '' }, payload(1),
    { ...payload(), ignored: 'x'.repeat(1_048_576) }]) {
    const resolve = createHubSpotPersonalKeyResolver({ now: () => 2, fetchImpl: async () => json(value) })
    await assert.rejects(resolve('fixture-key'), (error: unknown) =>
      error instanceof CustomerProviderError && error.code === 'INVALID_RESPONSE')
  }
})
test('the process cache remains bounded and evicts a completed exchange for a newly used key', async () => {
  let calls = 0
  const resolve = createHubSpotPersonalKeyResolver({ now: () => 0, fetchImpl: async () => {
    calls++
    return json(payload())
  } })
  for (let key = 0; key < 101; key++) await resolve(`fixture-key-${key}`)
  await resolve('fixture-key-100')
  assert.equal(calls, 101)
  await resolve('fixture-key-0')
  assert.equal(calls, 102)
})
