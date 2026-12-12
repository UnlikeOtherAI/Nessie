import assert from 'node:assert/strict'
import test from 'node:test'
import Fastify from 'fastify'
import cors from '@fastify/cors'
import { createCorsOriginChecker } from '../src/lib/server-origin-policy.js'
import { registerHomepageRegionRoutes } from '../src/routes/homepage-region.js'
import { homepageRegionForIp } from '../src/services/homepage-region.js'

// Public DNS/registry addresses exercise the shipped database without network requests.
test('homepage region: EU only for recognized member-country addresses', async () => {
  for (const ip of ['217.31.205.50', '193.0.6.139']) {
    assert.equal((await homepageRegionForIp(ip)).region, 'eu', ip)
  }
  for (const ip of ['8.8.8.8', '2001:4860:4860::8888', '::ffff:8.8.8.8', '81.2.69.142',
    '127.0.0.1', '::1', '192.0.2.1']) {
    assert.equal((await homepageRegionForIp(ip)).region, 'world', ip)
  }
})

test('homepage region: names the country for the landing page language offer', async () => {
  assert.deepEqual(await homepageRegionForIp('217.31.205.50'), { region: 'eu', country: 'CZ' })
  assert.deepEqual(await homepageRegionForIp('127.0.0.1'), { region: 'world', country: null })
})

test('homepage region: anonymous response cannot be cached or spoofed with country/IP inputs', async () => {
  const app = Fastify({ trustProxy: false })
  registerHomepageRegionRoutes(app, new Set())
  try {
    const response = await app.inject({
      url: '/api/v1/identity/homepage-region?ip=217.31.205.50&country=CZ', remoteAddress: '8.8.8.8',
      headers: { 'x-forwarded-for': '217.31.205.50', 'cf-ipcountry': 'CZ', 'accept-language': 'cs' },
    })
    assert.equal(response.statusCode, 200)
    assert.equal(response.headers['cache-control'], 'private, no-store')
    assert.deepEqual(response.json(), { data: { region: 'world', country: 'US' } })
  } finally { await app.close() }
})

test('homepage region: uses only the configured trusted proxy hop', async () => {
  const app = Fastify({ trustProxy: 'loopback' })
  registerHomepageRegionRoutes(app, new Set())
  try {
    const eu = await app.inject({ url: '/api/v1/identity/homepage-region', headers: { 'x-forwarded-for': '217.31.205.50' } })
    assert.deepEqual(eu.json(), { data: { region: 'eu', country: 'CZ' } })
    const spoof = await app.inject({
      url: '/api/v1/identity/homepage-region', headers: { 'x-forwarded-for': '217.31.205.50, 8.8.8.8' },
    })
    assert.deepEqual(spoof.json(), { data: { region: 'world', country: 'US' } })
  } finally { await app.close() }
})


test('homepage region: landing CORS is exact, anonymous and scoped to this route', async () => {
  const app = Fastify()
  await app.register(cors, {
    credentials: true,
    origin: createCorsOriginChecker({
      mode: 'hosted', allowedOrigins: new Set(['https://app.nessie.works']),
      teamHostBaseDomain: 'nessie.works',
    }),
  })
  registerHomepageRegionRoutes(app, new Set(['https://nessie.works', 'https://www.nessie.works']))
  app.get('/api/other', async () => ({ data: {} }))
  try {
    for (const origin of ['https://nessie.works', 'https://www.nessie.works']) {
      const response = await app.inject({ url: '/api/v1/identity/homepage-region', headers: { origin } })
      assert.equal(response.statusCode, 200)
      assert.equal(response.headers['access-control-allow-origin'], origin)
      assert.equal(response.headers['access-control-allow-credentials'], undefined)
      assert.equal(response.headers.vary, 'Origin')
      assert.equal(response.headers['cache-control'], 'private, no-store')
    }
    for (const origin of ['https://evil-nessie.works', 'https://nessie.works.evil.com', 'null']) {
      const response = await app.inject({ url: '/api/v1/identity/homepage-region', headers: { origin } })
      assert.equal(response.headers['access-control-allow-origin'], undefined)
    }
    const other = await app.inject({ url: '/api/other', headers: { origin: 'https://nessie.works' } })
    assert.equal(other.headers['access-control-allow-origin'], undefined)
  } finally { await app.close() }
})
