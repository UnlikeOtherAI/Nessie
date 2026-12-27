import http from 'node:http'
import { fileURLToPath } from 'node:url'
import { resolveDevPorts } from '../../../scripts/dev-ports.mjs'
import { createSmsApi } from './sms-api.mjs'
import { createClientsFixture } from './comms.mjs'
import { agentId, now, teamId } from './seed.mjs'

/** A real HTTP boundary for the ordinary Admin; never forwards to the live API or Twilio. */
export const startSmsMockServer = async ({ port, publicOrigin }) => {
  const sms = createSmsApi()
  let clients = createClientsFixture(sms)
  const sessions = new Map()
  const initialSession = { teamId, role: 'owner', superAdmin: false }
  let telephoneReview = false
  let telephoneSenderReady = false
  let telephone = null
  const telephoneChallengeId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
  const telephoneCalls = []
  const voiceCalls = []
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost')
    const path = url.pathname
    const direct = (body, status = 200) => {
      res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' })
      res.end(JSON.stringify(body))
    }
    const json = (data, status = 200) => direct({ data }, status)
    try {
      let raw = ''
      for await (const chunk of req) {
        raw += chunk
        if (raw.length > 64 * 1024) throw Object.assign(new Error('Mock request too large.'), { status: 413 })
      }
      const body = raw ? JSON.parse(raw) : {}
      const cookie = /sms-review=([\w-]+)/.exec(req.headers.cookie ?? '')?.[1]
      const bearer = req.headers.authorization?.replace('Bearer ', '')
      const session = sessions.get(bearer ?? cookie) ?? { ...initialSession }
      if (bearer ?? cookie) sessions.set(bearer ?? cookie, session)
      if (path === '/health') return json({ status: 'ok', mode: 'sms-ui-mock' })
      if (path.startsWith('/api/sms-handoff/')) {
        const id = sms.inquiry(path.split('/').at(-1), req.method === 'POST')
        res.writeHead(200, { 'content-type': 'text/html', 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' })
        res.end('<!doctype html><html lang="en"><meta name="viewport" content="width=device-width,initial-scale=1">'
          + '<title>Sample identity verification</title><body style="font:18px system-ui;max-width:32rem;margin:4rem auto;padding:1rem">'
          + '<h1>Sample identity verification</h1><p>No documents, camera or personal information are collected.</p>'
          + (req.method === 'POST' ? '<p>Sample check complete. Return to Nessie to continue.</p>'
            : '<p>This simulates the handoff to a provider. It is not a Twilio verification.</p>'
              + '<form method="post"><button style="padding:1rem">Complete sample verification</button></form>')
          + '<p><a href="/admin/phone-numbers/applications/' + encodeURIComponent(id) + '?step=verification">Return to Nessie</a></p></body></html>')
        return
      }
      if (path === '/__sms-review/control' && req.method === 'POST') {
        // Test driver only. Bound to loopback; never included in production.
        if (!['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress)) {
          throw Object.assign(new Error('Local test driver only.'), { status: 403 })
        }
        if (body.reset) {
          sms.reset(body.scenario); clients = createClientsFixture(sms)
          telephoneReview = false; telephoneSenderReady = false; telephone = null
          telephoneCalls.length = 0
          voiceCalls.length = 0
          Object.assign(initialSession, { teamId, role: 'owner', superAdmin: false })
          for (const value of sessions.values()) Object.assign(value, initialSession)
        }
        if (body.failNext) sms.failNext(body.failNext)
        if (body.takeNumber) sms.takeNumber(body.takeNumber)
        if (body.hideCheckout) sms.hideCheckout(body.hideCheckout)
        if (body.regionRequired) sms.requireRegion()
        if (body.operationId && body.acquisitionState) sms.acquisitionEvent(body.operationId, body.acquisitionState)
        if (body.operationId && body.paymentState) sms.paymentEvent(body.operationId, body.paymentState)
        if (body.applicationId && body.status) sms.providerEvent(body.applicationId, body.status)
        if (body.applicationId && body.verificationState) {
          sms.verificationEvent(body.applicationId, body.verificationState)
        }
        if (body.role) for (const value of sessions.values()) value.role = body.role
        if (body.teamId) for (const value of sessions.values()) value.teamId = body.teamId
        if (typeof body.superAdmin === 'boolean') {
          initialSession.superAdmin = body.superAdmin
          for (const value of sessions.values()) value.superAdmin = body.superAdmin
        }
        if (body.role) initialSession.role = body.role
        if (body.teamId) initialSession.teamId = body.teamId
        if (typeof body.telephoneReview === 'boolean') telephoneReview = body.telephoneReview
        if (typeof body.telephoneSenderReady === 'boolean') telephoneSenderReady = body.telephoneSenderReady
        if (body.connectCall && voiceCalls[0]) {
          voiceCalls[0].status = 'in-progress'
          voiceCalls[0].answeredAt = new Date().toISOString()
        }
        if (body.seedCall) voiceCalls.unshift({ id: crypto.randomUUID(), direction: 'inbound',
          fromNumber: telephone?.number ?? '+447700900999', toNumber: sms.state.numbers[0].number,
          status: 'completed', billingState: 'settled', dispatchState: 'accepted',
          createdAt: new Date().toISOString(), answeredAt: new Date().toISOString(),
          endedAt: new Date().toISOString(), agentId, historyAvailable: true, transfer: null,
          participantSubject: 'alex-uoa-subject', durationSeconds: 61, consumedCredits: '1.5' })
        return json({ calls: sms.calls, telephoneCalls })
      }
      const request = { url: () => 'http://localhost' + req.url, method: () => req.method,
        postData: () => raw || null, postDataJSON: () => body, headers: () => req.headers }
      const route = { fulfill: (options = {}) => {
        res.writeHead(options.status ?? 200, { 'content-type': options.contentType ?? 'application/json',
          'cache-control': 'no-store', ...options.headers }); res.end(options.body ?? '')
      } }
      const getMe = async () => {
        let me
        await clients.base.respond({ fulfill: (options) => { me = JSON.parse(options.body).data } },
          { ...request, method: () => 'GET', url: () => 'http://localhost/api/auth/me' })
        me.context.teamId = session.teamId
        me.user.roleIds = [session.role]
        me.user.superAdmin = session.superAdmin
        if (telephoneReview) me.auth = { ...me.auth, providerId: 'uoa', providerType: 'uoa' }
        return me
      }
      if (path === '/api/auth/refresh' || path === '/api/auth/switch-context') {
        if (body.teamId && path === '/api/auth/switch-context') {
          if (!sms.state.teams.some((row) => row.id === body.teamId)) throw new Error('Unknown team.')
          session.teamId = body.teamId
        }
        const token = bearer ?? cookie ?? crypto.randomUUID()
        sessions.set(token, session)
        res.setHeader('set-cookie', 'sms-review=' + token + '; Path=/; HttpOnly; SameSite=Lax')
        return json({ token, me: await getMe() })
      }
      if (path === '/api/auth/me') return json(await getMe())
      if (path === '/api/v1/identity/team/members' && req.method === 'GET') {
        const me = await getMe()
        res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' })
        res.end(JSON.stringify({ data: { items: [
          { uoaSub: 'alex-uoa-subject', userId: me.user.id, displayName: 'Alex Example',
            email: 'alex@example.com', status: 'ACTIVE' },
          { uoaSub: 'sofia-uoa-subject', displayName: 'Sofia Rossi',
            email: 'sofia@example.com', status: 'ACTIVE' },
        ], permissions: {} }, meta: { hasMore: false, nextCursor: null, prevCursor: null } }))
        return
      }
      if (telephoneReview && path === '/api/v1/identity/statuses' && req.method === 'GET') return json([])
      if (telephoneReview && path === '/api/v1/workflows/settings/scoped' && req.method === 'GET') return json({ settings: [] })
      if (telephoneReview && path === '/api/v1/identity/organizations/current' && req.method === 'GET') {
        return json({ id: '22222222-2222-4222-8222-222222222222', name: 'Sample organisation',
          logoAttachmentId: null, nameManagedExternally: true, theme: null,
          administration: { status: 'allowed' } })
      }
      if (telephoneReview && path.startsWith('/api/v1/comms/voice/telephone/profile')) {
        telephoneCalls.push({ path, method: req.method, body })
        const profile = () => ({ phone: telephone })
        if (path === '/api/v1/comms/voice/telephone/profile' && req.method === 'GET') {
          return json({ ...profile(), canVerify: telephoneSenderReady })
        }
        if (path === '/api/v1/comms/voice/telephone/profile' && req.method === 'POST') {
          telephone = { number: telephone?.number ?? null, pendingNumber: body.number,
            verifiedAt: telephone?.verifiedAt ?? null, visibility: telephone?.visibility ?? 'private' }
          return json(profile())
        }
        if (path.endsWith('/start') && req.method === 'POST' && telephoneSenderReady
          && body.number === (telephone?.pendingNumber ?? telephone?.number)) {
          return json({ challengeId: telephoneChallengeId, expiresAt: '2036-10-21T12:00:00.000Z' })
        }
        if (path.endsWith('/verify') && req.method === 'POST' && body.code === '123456'
          && body.challengeId === telephoneChallengeId
          && telephone?.pendingNumber) {
          telephone = { number: telephone.pendingNumber, pendingNumber: null,
            verifiedAt: '2026-10-21T12:00:00.000Z', visibility: 'private' }
          return json(profile())
        }
        if (path.endsWith('/visibility') && req.method === 'POST' && telephone?.verifiedAt) {
          telephone = { ...telephone, visibility: body.visibility }
          return json(profile())
        }
        if (path === '/api/v1/comms/voice/telephone/profile' && req.method === 'DELETE') {
          telephone = null
          return json(profile())
        }
        throw Object.assign(new Error('Telephone action unavailable.'), { status: 409 })
      }
      if (path === '/api/v1/comms/voice/telephone/usage' && req.method === 'GET') {
        return direct({ month: url.searchParams.get('month'), people: voiceCalls.length ? [{
          subject: 'alex-uoa-subject', calls: voiceCalls.length, connectedSeconds: 61,
          billedMinutes: 2, phoneCredits: '1.5', unsettledCalls: 0,
        }] : [] })
      }
      if (path === '/api/v1/comms/voice/telephone/calls') {
        if (req.method === 'GET') {
          const numberId = url.searchParams.get('numberId')
          return direct({ calls: numberId ? voiceCalls.filter((call) => call.numberId === numberId) : voiceCalls })
        }
        if (req.method === 'POST') {
          const source = sms.state.numbers.find((number) => number.id === body.numberId)
          if (!source?.voiceAllowed) throw Object.assign(new Error('Calls are off.'), { status: 409 })
          const existing = voiceCalls.find((call) => call.idempotencyKey === body.idempotencyKey)
          if (existing) return direct({ id: existing.id, state: existing.status })
          const call = { id: crypto.randomUUID(), idempotencyKey: body.idempotencyKey, numberId: source.id,
            direction: 'outbound', fromNumber: source.number, toNumber: body.to,
            status: 'ringing', billingState: 'reserved', dispatchState: 'accepted',
            createdAt: new Date().toISOString(), answeredAt: null, endedAt: null,
            agentId: source.voiceAgentId, historyAvailable: true, transfer: null,
            participantSubject: 'alex-uoa-subject', durationSeconds: null, consumedCredits: null }
          voiceCalls.unshift(call)
          return direct({ id: call.id, state: call.status })
        }
      }
      const callPath = /^\/api\/v1\/comms\/voice\/telephone\/calls\/([^/]+)\/(history|transfer|end)$/.exec(path)
      if (callPath) {
        const call = voiceCalls.find((entry) => entry.id === callPath[1])
        if (!call) throw Object.assign(new Error('Call not found.'), { status: 404 })
        if (callPath[2] === 'history' && req.method === 'GET') return direct({ id: call.id,
          status: call.status, startedAt: call.createdAt, endedAt: call.endedAt,
          callerTranscriptAvailable: false, transcriptKind: 'assistant_generated_text',
          playbackVerified: false, truncated: false, entries: [{ id: 'agent-speech', role: 'assistant',
            source: 'ledger_openai_audio_transcript', text: 'Hello, this is your assistant.',
            receivedAt: call.createdAt }], transfer: call.transfer })
        if (callPath[2] === 'transfer' && req.method === 'POST') {
          call.status = 'in-progress'
          call.transfer ??= { id: crypto.randomUUID(), to: body.to, state: 'dialing',
            status: 'ringing', billingState: 'reserved', deadline: new Date(Date.now() + 30_000).toISOString(),
            createdAt: new Date().toISOString() }
          return direct(call.transfer)
        }
        if (callPath[2] === 'end' && req.method === 'POST') {
          call.status = 'completed'; call.endedAt = new Date().toISOString()
          return direct({ id: call.id, status: call.status })
        }
      }
      if (path.startsWith('/api/v1/comms/sms-administration/endpoints/') && path.endsWith('/inbox-access') && req.method === 'POST') {
        return json({ id: sms.state.numbers[0].id })
      }
      if (path === '/api/v1/agents' || path === '/api/v1/agents/all') return json(session.teamId === teamId ? [{
        id: agentId, teamId, name: 'Alex · client assistant', role: 'Client support', status: 'idle', visibility: 'team',
        lastActivityAt: now, todosEnabled: true, createdAt: now, updatedAt: now, channelIds: [],
      }] : [])
      if (path.startsWith('/api/v1/agents/') && path.endsWith('/avatar')) return route.fulfill({ status: 204 })
      // The organisation's billing region, as the API relays UOA's view (docs/standards/customer-billing.md).
      if (path === '/api/v1/billing-platform/billing/capability') return json({ canManageBilling: ['owner', 'admin'].includes(session.role),

          canReadTeamUsage: false, canReadStatement: false, scope: { organisationId: 'sms-review-org', teamId: session.teamId,
          tokenVersion: 1, userId: 'sms-review-user' } })
      if (path === '/api/v1/billing-platform/billing/region') return json(sms.billingRegion(req.method, body, session.role))
      if (path.startsWith('/api/v1/comms/sms-administration/')) return json(await sms.handle({
        path, method: req.method, body, ...session, origin: publicOrigin, query: url.searchParams,
      }))
      if (path === '/api/v1/identity/teams') return json(sms.state.teams.map((team) => ({ ...team,
        projectId: clients.base.ids.mailbox, callProvider: 'jitsi', createdAt: now,
        memberCount: 1, externallyManaged: true,
        callProviderAvailability: { google_meet: false, jitsi: true, microsoft_teams: false } })))
      await clients.respond(route, request, session.teamId)
    } catch (error) {
      res.writeHead(error.status ?? 400, { 'content-type': 'application/json', 'cache-control': 'no-store' })
      res.end(JSON.stringify({ error: { code: error.code ?? 'SMS_REVIEW', message: error.message } }))
    }
  })
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, '127.0.0.1', resolve) })
  return { server, sms }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const ports = resolveDevPorts()
  await startSmsMockServer({ port: ports.api, publicOrigin: process.env.SMS_REVIEW_ORIGIN ?? 'http://localhost:' + ports.admin })
  console.log('SMS mock API listening on loopback port ' + ports.api)
}
