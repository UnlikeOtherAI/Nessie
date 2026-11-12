import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { registerBoundOAuthCallback } from '../src/routes/outbound-oauth-callback.js'
import { bindOutboundOAuth, bindingDigest } from '../src/services/outbound-oauth-binding.js'
import { createApiResponse } from '../src/lib/api.js'
import { metaApp, metaRouteDeps, withMetaFixture } from './comms-meta-fixture.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip
const cookies = (value: unknown) => (Array.isArray(value) ? value : [value])
  .map(item => String(item).split(';')[0]).join('; ')

// The actual shared route and persistent binding, across every callback family.
for (const path of ['/api/mcp/oauth/callback', '/api/comms/connections/google/callback',
  '/api/comms/connections/microsoft/callback', '/api/comms/connections/slack/callback',
  '/api/comms/meta/callback', '/api/comms/import-sources/mailchimp/callback',
  '/api/comms/import-sources/linkedin/callback']) {
  databaseTest(`${path}: GET stages; current account, team and assurance gate atomic completion`, async () => {
    await withMetaFixture(async fixture => {
      const app = metaApp()
      const deps = metaRouteDeps(fixture, fixture.memberId)
      let mode: 'original' | 'account' | 'team' | 'assurance' = 'original'
      const baseActor = deps.requireActorContext
      deps.requireActorContext = (request, reply) => {
        const actor = baseActor(request, reply)!
        if (mode === 'account') actor.actor.actorId = fixture.outsiderId as typeof actor.actor.actorId
        if (mode === 'team') actor.tenant.teamId = randomUUID() as typeof actor.tenant.teamId
        if (mode === 'assurance') actor.actionContext.uoaIdentity = {
          subject: 'different-assurance', organizationId: 'uoa-org', teamId: 'uoa-team', tokenVersion: 0,
          assuranceCredentialId: randomUUID(),
        }
        return actor
      }
      let exchanges = 0
      let denials = 0
      app.post('/start', async (request, reply) => {
        const state = randomUUID()
        await bindOutboundOAuth(deps, request, reply, deps.requireActorContext(request, reply)!, state, path)
        return { state }
      })
      registerBoundOAuthCallback(app, path, deps, async (_request, _reply, query) => {
        if (query.error) denials += 1
        else exchanges += 1
        return createApiResponse({ completed: !query.error })
      })
      try {
        for (const denied of [false, true]) {
          mode = 'original'
          const start = await app.inject({ method: 'POST', url: '/start' })
          const state = start.json().state as string
          const initialCookie = cookies(start.headers['set-cookie'])
          const completion = { method: 'POST' as const, url: path + '/complete', payload: { state } }
          const pending = await app.inject({ ...completion, headers: { cookie: initialCookie } })
          assert.deepEqual(pending.json().data, { pending: true })
          const query = new URLSearchParams({ state, ...(denied ? { error: 'access_denied' } : { code: 'provider-result' }) })
          const staged = await app.inject({ method: 'GET', url: path + '?' + query, headers: { cookie: initialCookie } })
          assert.equal(staged.statusCode, 200)
          assert.equal(exchanges, denied ? 1 : 0, 'GET never reaches the provider exchange')
          assert.equal(denials, 0, 'denial is staged too')
          const cookie = initialCookie + '; ' + cookies(staged.headers['set-cookie'])
          // Discarded GET response: only the initiating cookie remains. A
          // repeated identical callback restores the same result proof.
          const repeats = await Promise.all([0, 1].map(() => app.inject({
            method: 'GET', url: path + '?' + query, headers: { cookie: initialCookie },
          })))
          for (const repeated of repeats) {
            assert.equal(repeated.statusCode, 200)
            assert.equal(cookies(repeated.headers['set-cookie']), cookies(staged.headers['set-cookie']))
          }
          const replaced = new URLSearchParams({ state, code: 'replacement-result' })
          assert.equal((await app.inject({ method: 'GET', url: path + '?' + replaced,
            headers: { cookie: initialCookie } })).statusCode, 400)
          const before = await fixture.prisma.outboundOAuthBinding.findUniqueOrThrow({ where: { id: bindingDigest(state) } })
          assert.ok(before.callbackCiphertext)
          assert.ok(!before.callbackCiphertext.includes('provider-result'))
          assert.ok(!before.callbackCiphertext.includes(cookies(staged.headers['set-cookie']).split('=')[1]!))
          assert.equal(before.claimedAt, null)
          for (const switched of ['account', 'team', 'assurance'] as const) {
            mode = switched
            assert.equal((await app.inject({ ...completion, headers: { cookie } })).statusCode, 400)
            assert.equal(exchanges, denied ? 1 : 0)
          }
          mode = 'original'
          const missingProof = await app.inject({ ...completion, headers: { cookie: initialCookie } })
          assert.deepEqual(missingProof.json().data, { pending: true }, 'poll can arrive before GET delivers its result cookie')
          assert.equal(exchanges, denied ? 1 : 0)
          const forged = initialCookie + '; ' + cookies(staged.headers['set-cookie']).replace(/=.+$/, '=' + 'x'.repeat(43))
          assert.equal((await app.inject({ ...completion, headers: { cookie: forged } })).statusCode, 400)
          const results = await Promise.all([app.inject({ ...completion, headers: { cookie } }),
            app.inject({ ...completion, headers: { cookie } })])
          assert.deepEqual(results.map(result => result.statusCode).sort(), [200, 400])
          assert.equal((await app.inject({ ...completion, headers: { cookie } })).statusCode, 400)
          const consumed = await fixture.prisma.outboundOAuthBinding.findUniqueOrThrow({ where: { id: bindingDigest(state) } })
          assert.equal(consumed.callbackCiphertext, null)
          assert.equal(consumed.proofHash, null)
        }
        assert.equal(exchanges, 1)
        assert.equal(denials, 1)
      } finally { await app.close() }
    })
  })
}
