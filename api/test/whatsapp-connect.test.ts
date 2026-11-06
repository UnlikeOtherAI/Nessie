import assert from 'node:assert/strict'
import { randomInt, randomUUID } from 'node:crypto'
import test from 'node:test'
import Fastify from 'fastify'
import { registerWhatsAppConnectRoutes } from '../src/routes/comms/whatsapp-connect.js'
import { commsRouteDeps, withFixture } from './comms-fixture.js'
import { whatsappProviderFixture } from '../../packages/team-admin/test/whatsapp-provider-fixture.js'
import { createWhatsAppProvider, reconcileWhatsAppSender, type WhatsAppRuntime } from '@nessie/team-admin'
import { createWhatsAppSignupVerifier } from '@nessie/comms-meta'
import { fakeGraph, json } from '../../packages/comms-meta/test/fake-graph.js'

if (!process.env.DATABASE_URL) throw new Error('WhatsApp routes require an isolated migrated DATABASE_URL')
const adminOrigin = 'https://admin.example.test'
const signupOrigin = 'https://api.example.test'

test('real HTTP signup rejects cross-origin, replayed and changed results, then connects only after person confirmation',
  () => withFixture(async f => {
    const app = Fastify()
    const provider = whatsappProviderFixture(createWhatsAppProvider)
    let expectedPhone = ''
    const proof = fakeGraph([
      json({ access_token: 'synthetic-business-token', token_type: 'bearer' }),
      () => json({ data: [{ id: '55555555555', display_phone_number: expectedPhone }] }),
      () => json({ id: '55555555555', display_phone_number: expectedPhone,
        code_verification_status: 'VERIFIED', verified_name: 'Meta business name' }),
    ])
    const runtime: WhatsAppRuntime = { prisma: f.prisma, provider: provider.provider, publicOrigin: signupOrigin,
      encryption: 'synthetic-wa-route-root', appId: '11111111111', configurationId: '22222222222',
      solutionId: '33333333333', graphVersion: 'v26.0', admitNew: true,
      signupVerifier: createWhatsAppSignupVerifier({ appId: '11111111111', appSecret: 'synthetic-meta-app-secret',
        graphVersion: 'v26.0', fetchImpl: proof.fetchImpl }) }
    const deps = commsRouteDeps(f, f.memberId)
    Object.assign(deps, { parseHeaderValue: (value: string | undefined) => value,
      isJsonContentType: (request: { headers: Record<string, string> }) =>
        request.headers['content-type']?.startsWith('application/json') ?? false,
      allowedCorsOrigins: new Set([adminOrigin]), config: { mode: 'local' } })
    registerWhatsAppConnectRoutes(app, deps, runtime, { recovery: false })
    const post = (url: string, payload: unknown, origin = adminOrigin, token?: string) => app.inject({
      method: 'POST', url, payload, headers: { origin, ...(token ? { authorization: `Bearer ${token}` } : {}) },
    })
    try {
      assert.equal((await app.inject('/api/comms/whatsapp/status')).json().data.configured, true)
      const details = { idempotencyKey: randomUUID(), phoneNumber: `+44${randomInt(1_000_000_000, 9_999_999_999)}`,
        displayName: 'Pivovar Žízeň', locale: 'cs' }
      expectedPhone = details.phoneNumber
      assert.equal((await post('/api/comms/whatsapp/connect', details, 'https://attacker.example')).statusCode, 403)
      const started = await post('/api/comms/whatsapp/connect', details)
      assert.equal(started.statusCode, 200, started.body)
      const result = started.json().data
      const id = result.session.id as string
      const token = new URLSearchParams(new URL(result.launchUrl).hash.slice(1)).get('token')!
      const html = await app.inject('/api/comms/whatsapp/signup')
      assert.equal(html.statusCode, 200)
      assert.match(html.headers['content-security-policy'] as string, /frame-ancestors 'none'/)
      assert.equal(html.body.includes(token), false)
      const exchangePath = '/api/comms/whatsapp/signup/exchange'
      assert.equal((await post(exchangePath, { id, token }, adminOrigin)).statusCode, 403)
      const exchange = await post(exchangePath, { id, token }, signupOrigin)
      assert.equal(exchange.statusCode, 200, exchange.body)
      assert.equal(exchange.json().locale, 'cs')
      assert.equal(exchange.body.includes('synthetic-meta-app-secret'), false)
      assert.equal(exchange.body.includes(provider.parent.authToken), false)
      assert.equal((await post(exchangePath, { id, token }, signupOrigin)).statusCode, 403)
      const browserToken = exchange.json().browserToken as string
      const ids = { id, wabaId: '44444444444', phoneNumberId: '55555555555', code: 'synthetic-code' }
      assert.equal((await post('/api/comms/whatsapp/signup/result', { ...ids, code: undefined },
        signupOrigin, browserToken)).statusCode, 403)
      assert.equal((await post('/api/comms/whatsapp/signup/result', ids, signupOrigin, browserToken)).statusCode, 200)
      assert.equal((await post('/api/comms/whatsapp/signup/result', ids, signupOrigin, browserToken)).statusCode, 200)
      assert.equal((await post('/api/comms/whatsapp/signup/result', { ...ids, code: 'fresh-code-after-lost-response' },
        signupOrigin, browserToken)).statusCode, 200, 'the accepted proof remains authoritative for these same assets')
      assert.equal(proof.requests.length, 3, 'a lost save response does not consume the Meta code again')
      assert.equal(provider.state.accountCreates, 0, 'the public capability cannot provision an account')
      assert.equal((await post('/api/comms/whatsapp/signup/result', { ...ids, wabaId: '99999999999' },
        signupOrigin, browserToken)).statusCode, 409)
      const confirmed = await post(`/api/comms/whatsapp/connect/${id}/complete`, {})
      assert.equal(confirmed.statusCode, 200, confirmed.body)
      assert.equal(confirmed.json().data.state, 'registering')
      const sender = await f.prisma.commsWhatsAppSender.findUniqueOrThrow({ where: { sessionId: id } })
      await reconcileWhatsAppSender(runtime, sender.id)
      await reconcileWhatsAppSender(runtime, sender.id)
      const connected = await app.inject(`/api/comms/whatsapp/connect/${id}`)
      assert.equal(connected.json().data.state, 'connected')
      assert.ok(connected.json().data.endpointId)
      assert.equal(connected.body.includes(provider.child.authToken), false)
      assert.equal((await post('/api/comms/whatsapp/signup/result', ids, signupOrigin, browserToken)).statusCode, 403)
    } finally {
      await app.close()
      await f.prisma.commsWhatsAppSender.deleteMany({ where: { organizationId: f.organizationId } })
      await f.prisma.commsWhatsAppConnectSession.deleteMany({ where: { organizationId: f.organizationId } })
      await f.prisma.commsWhatsAppBusiness.deleteMany({ where: { organizationId: f.organizationId } })
    }
  }))

test('missing provider configuration exposes no signup page or start action', () => withFixture(async f => {
  const app = Fastify()
  registerWhatsAppConnectRoutes(app, commsRouteDeps(f, f.memberId), null, { recovery: false })
  try {
    assert.equal((await app.inject('/api/comms/whatsapp/signup')).statusCode, 404)
    assert.equal((await app.inject({ method: 'POST', url: '/api/comms/whatsapp/signup/exchange',
      payload: { id: randomUUID(), token: 'x'.repeat(43) } })).statusCode, 404)
  } finally { await app.close() }
}))
