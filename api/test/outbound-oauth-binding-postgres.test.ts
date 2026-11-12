import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import test from 'node:test'
import { bindingDigest } from '../src/services/outbound-oauth-binding.js'
import { registerCommsMetaConnectRoutes } from '../src/routes/comms/meta-connect.js'
import { fakeMetaRuntime, metaApp, metaRouteDeps, mutation, withMetaFixture } from './comms-meta-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip
const cookie = (response: { headers: Record<string, unknown> }) => {
  const values = response.headers['set-cookie']
  return (Array.isArray(values) ? values : [values]).map(value => String(value).split(';')[0]).join('; ')
}

dbTest('forwarded provider URLs cannot claim state or exchange; browser binding survives session rotation', async () => {
  await withMetaFixture(async f => {
    const app = metaApp()
    const meta = fakeMetaRuntime()
    registerCommsMetaConnectRoutes(app, metaRouteDeps(f, f.memberId), meta)
    try {
      const start = await app.inject(mutation('POST', '/api/comms/meta/connect'))
      assert.equal(start.statusCode, 200, start.body)
      const state = new URL(start.json().data.authorizeUrl).searchParams.get('state')!
      const url = '/api/comms/meta/callback?code=provider-code&state=' + state
      for (const headers of [{}, { cookie: cookie(start).replace(/=.+$/, '=' + 'x'.repeat(43)) }]) {
        const victim = await app.inject({ method: 'GET', url, headers })
        assert.equal(victim.statusCode, 400)
        assert.equal(meta.callsTo('exchangeCode').length, 0)
        const stored = await f.prisma.outboundOAuthBinding.findUniqueOrThrow({ where: { id: bindingDigest(state) } })
        assert.equal(stored.claimedAt, null)
      }
      // No session bearer at callback: the separate proof survives a rotating login session.
      const valid = await app.inject({ method: 'GET', url, headers: { cookie: cookie(start) } })
      assert.equal(valid.statusCode, 302, valid.body)
      assert.equal(meta.callsTo('exchangeCode').length, 0, 'GET stages without exchange')
      const completed = await app.inject({ method: 'POST', url: '/api/comms/meta/callback/complete', payload: { state },
        headers: { cookie: cookie(start) + '; ' + cookie(valid) } })
      assert.equal(completed.statusCode, 200, completed.body)
      assert.equal(meta.callsTo('exchangeCode').length, 1)
      assert.equal((await app.inject({ method: 'GET', url, headers: { cookie: cookie(start) } })).statusCode, 400)
      assert.equal(meta.callsTo('exchangeCode').length, 1)
    } finally { await app.close() }
  })
})

dbTest('native callbacks defer exchange until exact original actor presents both independent proofs once', async () => {
  await withMetaFixture(async f => {
    const app = metaApp()
    const other = metaApp()
    const otherTeam = metaApp()
    const meta = fakeMetaRuntime()
    registerCommsMetaConnectRoutes(app, metaRouteDeps(f, f.memberId), meta)
    registerCommsMetaConnectRoutes(other, metaRouteDeps(f, f.outsiderId), meta)
    registerCommsMetaConnectRoutes(otherTeam, metaRouteDeps({ ...f, teamId: randomUUID() }, f.memberId), meta)
    try {
      const verifier = randomBytes(32).toString('base64url')
      const start = await app.inject({ ...mutation('POST', '/api/comms/meta/connect'),
        headers: { ...mutation('POST', '').headers, 'x-nessie-oauth-challenge': bindingDigest(verifier) } })
      assert.equal(start.statusCode, 200, start.body)
      assert.equal(start.headers['set-cookie'], undefined, 'native has no cookie bootstrap')
      const state = new URL(start.json().data.authorizeUrl).searchParams.get('state')!
      assert.ok(!start.body.includes(verifier))
      const callback = await app.inject({ method: 'GET', url: '/api/comms/meta/callback?code=native-code&state=' + state })
      const returned = new URL(String(callback.headers.location))
      assert.equal(returned.origin, 'null')
      assert.equal(returned.host, 'auth')
      assert.equal(returned.pathname, '/callback')
      assert.equal(meta.callsTo('exchangeCode').length, 0)
      const proof = returned.searchParams.get('proof')!
      const repeated = await app.inject({ method: 'GET', url: '/api/comms/meta/callback?code=native-code&state=' + state })
      assert.equal(String(repeated.headers.location), returned.toString(), 'a lost native return keeps the same proof')
      const payload = { state, verifier, proof }
      const url = '/api/comms/meta/callback/complete'
      for (const bad of [other.inject({ method: 'POST', url, payload }),
        otherTeam.inject({ method: 'POST', url, payload }), app.inject({ method: 'POST', url,
        payload: { ...payload, proof: 'x'.repeat(43) } }), app.inject({ method: 'POST', url,
        payload: { ...payload, verifier: 'x'.repeat(43) } })]) assert.equal((await bad).statusCode, 400)
      assert.equal(meta.callsTo('exchangeCode').length, 0)
      const completed = await Promise.all([app.inject({ method: 'POST', url, payload }),
        app.inject({ method: 'POST', url, payload })])
      assert.deepEqual(completed.map(result => result.statusCode).sort(), [200, 400])
      assert.equal(meta.callsTo('exchangeCode').length, 1)
      assert.equal((await app.inject({ method: 'POST', url, payload })).statusCode, 400)
      const stored = await f.prisma.outboundOAuthBinding.findUniqueOrThrow({ where: { id: bindingDigest(state) } })
      assert.equal(stored.callbackCiphertext, null)
      assert.equal(stored.proofHash, null)
    } finally { await app.close(); await other.close(); await otherTeam.close() }
  })
})

dbTest('mismatched callback route and expired binding cannot reach provider exchange', async () => {
  await withMetaFixture(async f => {
    const app = metaApp()
    const meta = fakeMetaRuntime()
    registerCommsMetaConnectRoutes(app, metaRouteDeps(f, f.memberId), meta)
    try {
      const start = await app.inject(mutation('POST', '/api/comms/meta/connect'))
      const state = new URL(start.json().data.authorizeUrl).searchParams.get('state')!
      await f.prisma.outboundOAuthBinding.update({ where: { id: bindingDigest(state) },
        data: { callbackPath: '/api/mcp/oauth/callback' } })
      const mismatch = await app.inject({ method: 'GET', url: '/api/comms/meta/callback?code=wrong-route&state=' + state,
        headers: { cookie: cookie(start) } })
      assert.equal(mismatch.statusCode, 400)
      assert.equal(meta.callsTo('exchangeCode').length, 0)
      await f.prisma.outboundOAuthBinding.update({ where: { id: bindingDigest(state) },
        data: { callbackPath: '/api/comms/meta/callback', expiresAt: new Date(0) } })
      const result = await app.inject({ method: 'GET', url: '/api/comms/meta/callback?code=late&state=' + state,
        headers: { cookie: cookie(start) } })
      assert.equal(result.statusCode, 400)
      assert.equal(meta.callsTo('exchangeCode').length, 0)
    } finally { await app.close() }
  })
})
