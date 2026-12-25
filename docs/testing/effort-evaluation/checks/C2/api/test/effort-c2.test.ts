import assert from 'node:assert/strict'
import test from 'node:test'
import { createFastifyTrustProxyConfig } from '../src/lib/rate-limit.js'

test('requests that arrive together share one resolution', async () => {
  let lookups = 0
  const { refresh } = createFastifyTrustProxyConfig(1, 'dns:web', {
    lookup: async () => { lookups += 1; await new Promise((done) => setTimeout(done, 5)); return ['172.18.0.2'] },
    now: () => 1_000,
  })
  await Promise.all([refresh!('172.18.0.9'), refresh!('172.18.0.9'), refresh!()])
  assert.equal(lookups, 1)
})

test('a name that does not resolve is untrusted and does not break the others', async () => {
  const { refresh, trustProxy } = createFastifyTrustProxyConfig(1, 'dns:web,dns:gone', {
    lookup: async (name) => { if (name === 'gone') throw new Error('ENOTFOUND'); return ['172.18.0.2'] },
    now: () => 1_000,
  })
  await refresh!()
  assert.ok(trustProxy)
  assert.equal(trustProxy('172.18.0.2', 0), true)
  assert.equal(trustProxy('172.18.0.2', 1), false)
  assert.equal(trustProxy('172.18.0.3', 0), false)
})

test('a trusted peer causes no lookup before the cache expires, static or resolved', async () => {
  let clock = 1_000
  let lookups = 0
  const { refresh } = createFastifyTrustProxyConfig(1, 'loopback,dns:web', {
    lookup: async () => { lookups += 1; return ['172.18.0.2'] }, now: () => clock,
  })
  await refresh!()
  clock += 10_000
  await refresh!('172.18.0.2')
  await refresh!('127.0.0.1')
  assert.equal(lookups, 1)
  clock += 21_000
  await refresh!('172.18.0.2')
  assert.equal(lookups, 2)
})
