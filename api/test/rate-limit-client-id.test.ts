import assert from 'node:assert/strict'
import test from 'node:test'

import { createFastifyTrustProxyConfig } from '../src/lib/rate-limit.js'

test('only configured proxy addresses within the hop limit are trusted', () => {
  assert.equal(createFastifyTrustProxyConfig(0).trustProxy, false)
  const { trustProxy } = createFastifyTrustProxyConfig(2, 'loopback, 192.0.2.0/28')
  assert.ok(trustProxy)
  assert.equal(trustProxy('127.0.0.1', 0), true)
  assert.equal(trustProxy('::ffff:192.0.2.7', 1), true)
  assert.equal(trustProxy('192.0.2.7', 2), false)
  assert.equal(trustProxy('198.51.100.1', 0), false)
})

test('a named proxy is trusted only after its address resolves', async () => {
  const { trustProxy, refresh } = createFastifyTrustProxyConfig(1, 'dns:localhost')
  assert.ok(trustProxy && refresh)
  assert.equal(trustProxy('127.0.0.1', 0), false)
  await Promise.all([refresh(), refresh()])
  assert.equal(trustProxy('127.0.0.1', 0), true)
  assert.equal(trustProxy('198.51.100.1', 0), false)
})
