import assert from 'node:assert/strict'
import test from 'node:test'
import Fastify from 'fastify'
import { registerHomepageRegionRoutes } from '../src/routes/homepage-region.js'
import { homepageRegionForIp } from '../src/services/homepage-region.js'

// Public DNS/registry addresses exercise the shipped database without network requests.
test('homepage region: EU only for recognized member-country addresses', async () => {
  for (const ip of ['217.31.205.50', '193.0.6.139']) {
    assert.equal(await homepageRegionForIp(ip), 'eu', ip)
  }
  for (const ip of ['8.8.8.8', '2001:4860:4860::8888', '::ffff:8.8.8.8', '81.2.69.142',
    '127.0.0.1', '::1', '192.0.2.1']) {
    assert.equal(await homepageRegionForIp(ip), 'world', ip)
  }
})

test('homepage region: anonymous response cannot be cached or spoofed with country/IP inputs', async () => {
  const app = Fastify({ trustProxy: false })
  registerHomepageRegionRoutes(app)
  try {
    const response = await app.inject({
      url: '/api/homepage-region?ip=217.31.205.50&country=CZ', remoteAddress: '8.8.8.8',
      headers: { 'x-forwarded-for': '217.31.205.50', 'cf-ipcountry': 'CZ', 'accept-language': 'cs' },
    })
    assert.equal(response.statusCode, 200)
    assert.equal(response.headers['cache-control'], 'private, no-store')
    assert.deepEqual(response.json(), { data: { region: 'world' } })
  } finally { await app.close() }
})

test('homepage region: uses only the configured trusted proxy hop', async () => {
  const app = Fastify({ trustProxy: 1 })
  registerHomepageRegionRoutes(app)
  try {
    const eu = await app.inject({ url: '/api/homepage-region', headers: { 'x-forwarded-for': '217.31.205.50' } })
    assert.deepEqual(eu.json(), { data: { region: 'eu' } })
    const spoof = await app.inject({
      url: '/api/homepage-region', headers: { 'x-forwarded-for': '217.31.205.50, 8.8.8.8' },
    })
    assert.deepEqual(spoof.json(), { data: { region: 'world' } })
  } finally { await app.close() }
})
