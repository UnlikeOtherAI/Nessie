import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { registerCommsMetaConnectRoutes } from '../src/routes/comms/meta-connect.js'
import { registerWhatsAppConnectRoutes } from '../src/routes/comms/whatsapp-connect.js'
import { withFixture } from './comms-fixture.js'
import { fakeMetaRuntime, graphId, metaApp, metaRouteDeps, mutation } from './comms-meta-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip
const origin = 'https://api.example.test'
const native = '/api/comms/whatsapp/native'
const signup = '/api/comms/whatsapp/signup'
const complete = '/api/comms/whatsapp/complete'
const nativeMutation = (url: string, body: Record<string, unknown>) => {
  const request = mutation('POST', url, body)
  return { ...request, headers: { ...request.headers, origin } }
}

dbTest('WhatsApp browser completion is single-use and bound to the initiating member, team and audience', () =>
  withFixture(async fixture => {
    const { prisma, organizationId, teamId, memberId, outsiderId } = fixture
    await prisma.teamMember.create({ data: { teamId, userId: outsiderId } })
    const project = await prisma.project.create({ data: { organizationId, name: 'Another workspace' } })
    const otherTeam = await prisma.team.create({ data: { projectId: project.id, name: 'Another team' } })
    await prisma.teamMember.create({ data: { teamId: otherTeam.id, userId: memberId } })
    const meta = fakeMetaRuntime({}, { whatsAppLoginConfigId: '6001' })
    const code = 'fixture-provider-code'
    const token = 'fixture-provider-token'
    const phoneId = graphId()
    const businessId = graphId()
    let exchanges = 0
    let subscriptions = 0
    const fetchImpl: typeof import('@nessie/runtime').safeFetch = async (url, init) => {
      const { pathname: path, search } = new URL(String(url))
      assert.ok(!search.includes(token) && !search.includes(code))
      if (path.endsWith('/oauth/access_token')) {
        assert.equal(new URLSearchParams(String(init?.body)).get('code'), code)
        exchanges++
        return Response.json({ access_token: token })
      }
      if (path.endsWith('/' + businessId + '/phone_numbers')) {
        return Response.json({ data: [{ id: phoneId, display_phone_number: '+15550001234',
          code_verification_status: 'VERIFIED', platform_type: 'CLOUD_API', status: 'CONNECTED' }] })
      }
      assert.ok(path.endsWith('/' + businessId + '/subscribed_apps'))
      subscriptions++
      return Response.json({ success: true })
    }
    const signedIn = (userId: string, selectedTeam = teamId) => {
      const app = metaApp()
      const deps = metaRouteDeps({ ...fixture, teamId: selectedTeam }, userId)
      deps.allowedCorsOrigins.add(origin)
      registerWhatsAppConnectRoutes(app, deps, meta, fetchImpl)
      registerCommsMetaConnectRoutes(app, deps, meta)
      return app
    }
    const app = signedIn(memberId)
    const outsider = signedIn(outsiderId)
    const otherWorkspace = signedIn(memberId, otherTeam.id)
    try {
      const state = randomUUID()
      const started = await app.inject(nativeMutation(native + '/start', {
        state, app: 'family', transport: 'session', audience: 'personal',
      }))
      assert.equal(started.statusCode, 200, started.body)
      const { launchUrl, attempt } = started.json().data
      assert.equal(launchUrl, origin + signup + '?state=' + state)
      const browserPage = await app.inject({ method: 'GET', url: launchUrl })
      assert.equal(browserPage.statusCode, 200)
      assert.equal(browserPage.headers['referrer-policy'], 'no-referrer')
      assert.match(String(browserPage.headers['content-security-policy']), /frame-ancestors 'none'/)
      assert.ok(browserPage.body.includes('nessie-family://consent/callback'))
      for (const secret of [attempt, code, token, meta.config.appSecret]) assert.ok(!browserPage.body.includes(secret))

      const resultBody = { state, code, phoneId, businessId }
      const postBrowserResult = (source: string) => app.inject({
        method: 'POST', url: signup, headers: { origin: source, 'content-type': 'application/json' }, payload: resultBody,
      })
      assert.equal((await postBrowserResult('https://other.example.test')).statusCode, 403)
      const saved = await postBrowserResult(origin)
      assert.equal(saved.statusCode, 200, saved.body)
      const { receipt } = saved.json()
      assert.deepEqual(Object.keys(saved.json()), ['receipt'])
      assert.equal((await postBrowserResult(origin)).statusCode, 409)
      const stored = await prisma.ephemeralAuthToken.findFirstOrThrow({
        where: { kind: 'comms_meta_connect_session', organizationId },
      })
      assert.equal((stored.payload as Record<string, unknown>).status, 'authorized')
      assert.ok(stored.secretCiphertext && !stored.secretCiphertext.includes(code))
      assert.equal((await app.inject({ method: 'GET', url: '/api/comms/meta/connect/' + stored.subjectId })).statusCode, 404)
      const wrongCallback = await app.inject({
        method: 'GET', url: '/api/comms/meta/callback?' + new URLSearchParams({ state: stored.lookupKey, code }),
      })
      assert.match(String(wrongCallback.headers.location), /error=state_invalid$/)

      const preview = nativeMutation(native + '/preview', { state, attempt, receipt })
      assert.equal((await outsider.inject(preview)).statusCode, 409)
      assert.equal((await otherWorkspace.inject(preview)).statusCode, 409)
      assert.equal((await app.inject(nativeMutation(native + '/preview',
        { state, attempt, receipt: randomUUID() }))).statusCode, 409)
      assert.equal(exchanges, 0)
      const reviews = await Promise.all([app.inject(preview), app.inject(preview)])
      assert.deepEqual(reviews.map(response => response.statusCode).sort(), [200, 409])
      assert.equal(exchanges, 1)
      const reviewed = reviews.find(response => response.statusCode === 200)!
      assert.ok(!reviewed.body.includes(token))
      const { proof, address, needsRegistration } = reviewed.json().data
      assert.equal(address, '+15550001234')
      assert.equal(needsRegistration, false)
      assert.equal((await prisma.ephemeralAuthToken.findUniqueOrThrow({
        where: { kind_lookupKey: { kind: stored.kind, lookupKey: stored.lookupKey } },
      })).secretCiphertext, null)
      assert.equal(await prisma.commsEndpoint.count({ where: { whatsappPhoneId: phoneId } }), 0)
      assert.equal((await app.inject(nativeMutation(complete, { proof, audience: 'team' }))).statusCode, 409)
      assert.equal(subscriptions, 0)
      const connected = await app.inject(nativeMutation(complete, { proof, audience: 'personal' }))
      assert.equal(connected.statusCode, 200, connected.body)
      const binding = await prisma.commsEndpoint.findUniqueOrThrow({ where: { id: connected.json().data.endpointId } })
      assert.deepEqual([binding.teamId, binding.audience, binding.personalOwnerUserId], [teamId, 'personal', memberId])
      assert.equal(subscriptions, 1)
    } finally {
      await Promise.all([app.close(), outsider.close(), otherWorkspace.close()])
    }
  }))
