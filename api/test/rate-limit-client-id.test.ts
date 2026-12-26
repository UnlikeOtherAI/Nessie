import assert from 'node:assert/strict'
import { Writable } from 'node:stream'
import test from 'node:test'

import Fastify from 'fastify'

import { createFastifyTrustProxyConfig } from '../src/lib/rate-limit.js'
import { normalizeClientIpForRateLimit } from '../src/services/rate-limit-identity.js'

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

test('a rotated DNS proxy address refreshes after cooldown without flooding DNS on untrusted peers', async () => {
  let clock = 1_000
  let webIp = '172.18.0.10'
  let lookups = 0
  const { trustProxy, refresh } = createFastifyTrustProxyConfig(1, 'dns:caddy,dns:nessie-web', {
    lookup: async (hostname) => {
      lookups += 1
      if (hostname === 'caddy') return ['172.18.0.2']
      if (hostname === 'nessie-web') return [webIp]
      return []
    },
    now: () => clock,
  })
  assert.ok(trustProxy && refresh)

  await refresh()
  assert.equal(lookups, 2)
  assert.equal(trustProxy('172.18.0.2', 0), true)
  assert.equal(trustProxy('172.18.0.10', 0), true)
  assert.equal(trustProxy('172.18.0.25', 0), false)

  // Simulate a blue-green rollout replacing nessie-web with a new container IP.
  webIp = '172.18.0.25'
  clock = 1_500
  await refresh('172.18.0.99')
  assert.equal(lookups, 2, 'unknown peers inside cooldown must not trigger a lookup')

  clock = 2_000
  await refresh('172.18.0.25')
  assert.equal(lookups, 4, 'unknown peer after cooldown refreshes DNS without waiting for 30s TTL')
  assert.equal(trustProxy('172.18.0.25', 0), true)
  assert.equal(trustProxy('172.18.0.10', 0), false)

  clock = 2_200
  await refresh('198.51.100.1')
  await refresh('198.51.100.1')
  assert.equal(lookups, 4, 'repeated untrusted traffic inside cooldown does not flood DNS')
  assert.equal(trustProxy('198.51.100.1', 0), false)
})

test('Fastify preserves forwarded origin and client IP from a DNS proxy after cache expiry', async () => {
  let clock = 1_000
  const proxies = createFastifyTrustProxyConfig(1, 'dns:nessie-web', {
    lookup: async () => ['127.0.0.1'],
    now: () => clock,
  })
  assert.ok(proxies.refresh)
  const sink = new Writable({ write(_chunk, _encoding, callback) { callback() } })
  const app = Fastify({
    trustProxy: proxies.trustProxy,
    logger: { level: 'info', stream: sink },
  })
  const { refresh } = proxies
  app.addHook('onReady', async () => { await refresh() })
  app.addHook('onRequest', async (request) => { await refresh(request.raw.socket?.remoteAddress) })
  app.get('/probe', async (request) => ({
    host: request.host,
    ip: request.ip,
    protocol: request.protocol,
  }))
  await app.ready()

  const headers = {
    'x-forwarded-for': '203.0.113.10',
    'x-forwarded-host': 'nessie.works',
    'x-forwarded-proto': 'https',
  }

  const first = (await app.inject({ method: 'GET', url: '/probe', headers })).json()
  assert.deepEqual(first, { host: 'nessie.works', ip: '203.0.113.10', protocol: 'https' })

  clock += 31_000
  const afterExpiry = (await app.inject({ method: 'GET', url: '/probe', headers })).json()
  assert.deepEqual(afterExpiry, { host: 'nessie.works', ip: '203.0.113.10', protocol: 'https' })
  await app.close()
})

test('IPv4-mapped IPv6 addresses collapse to their canonical IPv4 bucket without colliding', () => {
  assert.equal(normalizeClientIpForRateLimit('::ffff:203.0.113.10'), '203.0.113.10')
  assert.equal(normalizeClientIpForRateLimit('::FFFF:203.0.113.10'), '203.0.113.10')
  assert.notEqual(
    normalizeClientIpForRateLimit('::ffff:203.0.113.10'),
    normalizeClientIpForRateLimit('::ffff:203.0.113.11'),
  )
  assert.equal(normalizeClientIpForRateLimit('::1'), '::1')
})
