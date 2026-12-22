import assert from 'node:assert/strict'
import { afterEach, test } from 'node:test'

import { INLINE_CUSTOMER_SUPPORT_FLAG, OTHER_CODING_SESSIONS_FLAG } from '@nessie/schemas'

import {
  isInlineCustomerSupportEnabled, isOtherCodingSessionsEnabled, readUoaFeatureFlags, resetUoaFeatureFlagCache,
} from '../src/uoa-feature-flags.js'

const configured = { baseUrl: 'https://uoa.example.com', configUrl: 'https://nessie.example.com/uoa-config',
  appIdentifier: 'nessie', resolveHost: async () => ['93.184.216.34'] }

const answering = (body: unknown, status = 200) => {
  const requests: URL[] = []
  const fetchImpl = async (url: URL) => {
    requests.push(new URL(url))
    return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
  }
  return { requests, fetchImpl }
}

afterEach(() => resetUoaFeatureFlagCache())

test('inline customer support is on when UOA is not configured, and nothing is asked', async () => {
  const uoa = answering({ flags: { [INLINE_CUSTOMER_SUPPORT_FLAG]: false } })
  assert.equal(await isInlineCustomerSupportEnabled({ fetchImpl: uoa.fetchImpl, appIdentifier: '', configUrl: '' }), true)
  assert.equal(uoa.requests.length, 0)
})

test('only an explicit false from UOA turns inline customer support off', async () => {
  const off = answering({ flags: { [INLINE_CUSTOMER_SUPPORT_FLAG]: false } })
  assert.equal(await isInlineCustomerSupportEnabled({ ...configured, fetchImpl: off.fetchImpl }), false)
  const request = off.requests[0]
  assert.ok(request)
  assert.equal(request.pathname, '/apps/startup')
  assert.equal(request.searchParams.get('appIdentifier'), 'nessie')
  assert.equal(request.searchParams.get('config_url'), configured.configUrl)

  resetUoaFeatureFlagCache()
  const unknown = answering({ flags: { another_flag: false } })
  assert.equal(await isInlineCustomerSupportEnabled({ ...configured, fetchImpl: unknown.fetchImpl }), true)

  resetUoaFeatureFlagCache()
  const on = answering({ flags: { [INLINE_CUSTOMER_SUPPORT_FLAG]: true } })
  assert.equal(await isInlineCustomerSupportEnabled({ ...configured, fetchImpl: on.fetchImpl }), true)
})

test('a failing or malformed UOA answer leaves inline customer support on', async () => {
  const down = answering({}, 503)
  assert.equal(await isInlineCustomerSupportEnabled({ ...configured, fetchImpl: down.fetchImpl }), true)

  resetUoaFeatureFlagCache()
  const malformed = answering({ flags: 'off' })
  assert.equal(await isInlineCustomerSupportEnabled({ ...configured, fetchImpl: malformed.fetchImpl }), true)
})

test('other coding sessions stay off until UOA explicitly turns them on', async () => {
  assert.equal(await isOtherCodingSessionsEnabled({ appIdentifier: '', configUrl: '' }), false)
  for (const [body, status, expected] of [
    [{ flags: {} }, 200, false],
    [{ flags: { [OTHER_CODING_SESSIONS_FLAG]: false } }, 200, false],
    [{}, 503, false],
    [{ flags: { [OTHER_CODING_SESSIONS_FLAG]: true } }, 200, true],
  ] as const) {
    resetUoaFeatureFlagCache()
    const uoa = answering(body, status)
    assert.equal(await isOtherCodingSessionsEnabled({ ...configured, fetchImpl: uoa.fetchImpl }), expected)
  }
})

test('UOA is asked again only once its answer expires', async () => {
  let now = 1_000_000
  const uoa = answering({ flags: { [INLINE_CUSTOMER_SUPPORT_FLAG]: false }, cacheTtl: 30 })
  const deps = { ...configured, fetchImpl: uoa.fetchImpl, now: () => now }
  assert.deepEqual(await readUoaFeatureFlags(deps), { [INLINE_CUSTOMER_SUPPORT_FLAG]: false })
  now += 29_000
  await readUoaFeatureFlags(deps)
  assert.equal(uoa.requests.length, 1)
  now += 2_000
  await readUoaFeatureFlags(deps)
  assert.equal(uoa.requests.length, 2)
})
