import assert from 'node:assert/strict'
import { createPrivateKey, randomUUID } from 'node:crypto'
import test from 'node:test'
import Fastify from 'fastify'
import { BILLING_SMS_PATHS, BILLING_VOICE_PATHS } from '@unlikeotherai/billing-statement-protocol'
import { isAgentAccessibleToActor, resolveCommsSmsRuntime } from '@nessie/team-admin'
import { commsSourceFixture } from '../../packages/team-admin/test/comms-source-fixture.js'
import type { McpClientsRuntime } from '../src/mcp/clients-runtime.js'
import { registerMcpEndpointRoutes } from '../src/routes/mcp-endpoint.js'
import { registerPhoneCallRoutes } from '../src/routes/phone-calls.js'
import { registerAgentTelephoneVoiceRoutes } from '../src/routes/agent-telephone-voice.js'
import { registerTelephoneProfileRoutes } from '../src/routes/telephone-profile.js'
import { smsAdministrationContext } from '../src/routes/sms-administration-context.js'
import { registerSmsTeamAgentRoutes } from '../src/routes/sms-team-agents.js'
import type { RouteDeps } from '../src/routes/types.js'
import { mintAgentAccessCredential, verifyAgentAccessCredential } from '../src/services/mcp-agent/agent-credential.js'
import { authorizeUoaRequest } from '../src/services/uoa-request-authorization.js'
import { createRateLimiter } from '../src/services/rate-limit.js'
import { smsProviderFixture } from './sms-provider-fixture.js'

const loopbackFetch = globalThis.fetch

test('paired credit and call tools use signed UOA admission, Ledger entitlement and the carrier fixture',
  { timeout: 120_000 }, async t => {
    let cleanup = async () => {}
    t.after(() => cleanup())
    const f = await commsSourceFixture(t)
    const { prisma, org, team, agent } = f
    const app = Fastify()
    app.get('/health', async () => ({ ok: true }))
    const challengeId = randomUUID()
    const code = '129047'
    const smsSid = 'SM' + randomUUID().replaceAll('-', '')
    const serviceSid = 'MG' + randomUUID().replaceAll('-', '')
    const expiresAt = new Date(Date.now() + 300_000).toISOString()
    let profile: { number: string | null; pendingNumber: string | null;
      verifiedAt: string | null; visibility: 'private' | 'team' } | null = null
    let writtenCode: string | null = null
    cleanup = async () => {
      await app.close()
      await prisma.agentAccessCredential.deleteMany({ where: { organizationId: org.id } })
      await prisma.phoneCall.deleteMany({ where: { organizationId: org.id } })
      const smsOperations = await prisma.smsOperation.findMany({ where: { organizationId: org.id }, select: { id: true } })
      await prisma.queueJob.deleteMany({ where: { idempotencyKey: { in: smsOperations.flatMap(row => [
        `sms-financial:${row.id}`, `sms-prepaid-retire:${row.id}`,
      ]) } } })
      await prisma.smsOperation.deleteMany({ where: { organizationId: org.id } })
      await prisma.phoneVoiceBinding.deleteMany({ where: { allocation: { endpoint: { organizationId: org.id } } } })
      await prisma.smsAllocation.deleteMany({ where: { endpoint: { organizationId: org.id } } })
      await prisma.smsNumber.deleteMany({ where: { organizationId: org.id } })
      await prisma.smsApplication.deleteMany({ where: { business: { organizationId: org.id } } })
      await prisma.smsBusiness.deleteMany({ where: { organizationId: org.id } })
    }
    const proof = await f.identity(0)
    const identity = proof.raw.actionContext.uoaIdentity!
    const channel = await prisma.channel.create({ data: { label: 'Telephone fixture', slug: 'telephone-fixture',
      organizationId: org.id, projectId: team.projectId, teamId: team.id, visibility: 'public' } })
    await prisma.agentBinding.create({ data: { agentId: agent.id, channelId: channel.id } })
    const privateKey = createPrivateKey(Buffer.from(process.env.UOA_CONFIG_JWT_PRIVATE_KEY_B64!, 'base64'))
    const fixtureKey = 'uoa_app_synthetic_fixture_key'
    const ledgerOrigin = 'https://93.184.216.35'
    for (const [name, value] of Object.entries({
      UOA_BILLING_APP_KEY_NESSIE: fixtureKey, UOA_SMS_CUSTOMER_LIFECYCLE_APP_KEY_NESSIE: fixtureKey,
      UOA_SMS_ENTITLEMENT_APP_KEY_NESSIE: fixtureKey,
      UOA_SMS_RUNTIME_APP_KEY_NESSIE: fixtureKey, NESSIE_UOA_VOICE_RUNTIME_APP_KEY: fixtureKey,
      UOA_BILLING_ACTOR_PRIVATE_JWK_NESSIE: JSON.stringify({ ...privateKey.export({ format: 'jwk' }), kid: 'test' }),
      LEDGER_PUBLIC_URL: ledgerOrigin, LEDGER_PROXY_TOKEN: 'fixture-ledger',
      NESSIE_ADMIN_PUBLIC_URL: 'http://localhost:5761',
    })) {
      const previous = process.env[name]
      process.env[name] = value
      t.after(() => { if (previous === undefined) delete process.env[name]; else process.env[name] = previous })
    }
    const carrier = smsProviderFixture()
    const numberSid = 'PN' + randomUUID().replaceAll('-', '')
    const callSid = 'CA' + randomUUID().replaceAll('-', '')
    const from = '+447700900124', to = '+447700900456'
    const numberBusiness = await prisma.smsBusiness.create({ data: { organizationId: org.id, details: {} } })
    const application = await prisma.smsApplication.create({ data: { businessId: numberBusiness.id, country: 'GB',
      requirements: {}, fields: {}, issues: [], status: 'approved' } })
    const number = await prisma.smsNumber.create({ data: { organizationId: org.id, businessId: numberBusiness.id,
      applicationId: application.id, accountSid: carrier.provider.config.accountSid, providerSid: numberSid,
      number: from, name: 'Voice fixture', country: 'GB', status: 'setup' } })
    const acquisition = await prisma.smsOperation.create({ data: { organizationId: org.id, numberId: number.id,
      applicationId: application.id, key: randomUUID(), kind: 'acquire', state: 'succeeded', input: {} } })
    await prisma.commsEndpoint.update({ where: { id: f.endpoint.id }, data: { provider: 'sms', address: from } })
    const allocation = await prisma.smsAllocation.create({ data: { numberId: number.id, endpointId: f.endpoint.id } })
    const carrierConfig = carrier.provider.config
    const sms = resolveCommsSmsRuntime({ prisma, provider: carrier.provider, warn: () => undefined,
      noBundleRequired: async () => true, verifySenderReadiness: async () => true,
      verifyDestinationReadiness: async () => true, env: {
      TWILIO_ACCOUNT_SID: carrierConfig.accountSid, TWILIO_API_KEY_SID: carrierConfig.apiKeySid,
      TWILIO_API_KEY_SECRET: carrierConfig.apiKeySecret, TWILIO_AUTH_TOKEN: carrierConfig.webhookAuthToken,
      NESSIE_SMS_PUBLIC_ORIGIN: 'https://sms-api.example.test',
    } })
    assert.ok(sms)
    carrier.seedNumber(numberSid, from, `${sms.publicInboundUrl}?allocation=${allocation.id}`)
    const carrierNumber = carrier.resources.numbers.get(numberSid)!
    Object.assign(carrierNumber, { voice_url: null, voice_method: 'POST', capabilities: { voice: true, sms: true } })
    const carrierFetch = carrier.provider.fetchImpl
    let dialled = 0
    let carrierStatus = 'queued'
    let claimed = false
    carrier.provider.fetchImpl = async (input, init) => {
      const { pathname } = new URL(String(input))
      const form = new URLSearchParams(String(init?.body ?? ''))
      if (pathname.endsWith(`/${numberSid}.json`) && form.has('VoiceUrl')) {
        carrierNumber.voice_url = form.get('VoiceUrl') || null
        return Response.json(carrierNumber)
      }
      if (pathname.includes('/v2/PhoneNumbers/')) {
        const phone = decodeURIComponent(pathname.split('/').at(-1)!)
        return Response.json({ phone_number: phone, country_code: phone.startsWith('+44') ? 'GB' : 'US' })
      }
      if (pathname.endsWith(`/Services/${serviceSid}/PhoneNumbers/${numberSid}`)) {
        return Response.json({ sid: numberSid, phone_number: from, service_sid: serviceSid, account_sid: number.accountSid })
      }
      if (pathname.endsWith(`/Services/${serviceSid}`)) return Response.json({ sid: serviceSid,
        account_sid: number.accountSid, friendly_name: 'Telephone fixture', use_inbound_webhook_on_number: true,
        smart_encoding: number.smartEncoding, validity_period: number.validityPeriod })
      if (pathname.endsWith('/Messages.json') && init?.method === 'POST') {
        assert.equal(form.get('To'), to)
        assert.equal(form.get('MessagingServiceSid'), serviceSid)
        writtenCode = form.get('Body')?.match(/\b[0-9]{6}\b/)?.[0] ?? null
        return Response.json({ sid: smsSid, account_sid: number.accountSid, from, to, status: 'queued', error_code: null })
      }
      if (pathname.endsWith('/DialingPermissions/Countries/GB')) return Response.json({
        iso_code: 'GB', low_risk_numbers_enabled: true,
        high_risk_special_numbers_enabled: false, high_risk_tollfraud_numbers_enabled: false,
      })
      if (pathname.endsWith('/Calls.json')) {
        assert.equal(claimed, true, 'UOA must admit the paid dispatch before the carrier sees it')
        assert.equal(form.get('To'), to)
        assert.equal(form.get('From'), from)
        dialled++
        return Response.json({ sid: callSid, account_sid: number.accountSid, from, to, status: carrierStatus }, { status: 201 })
      }
      if (pathname.endsWith(`/Calls/${callSid}.json`)) {
        if (form.get('Status') === 'completed') carrierStatus = 'completed'
        return Response.json({ sid: callSid, account_sid: number.accountSid, from, to, status: carrierStatus })
      }
      return carrierFetch(input, init)
    }
    const model = { provider: 'openai' as const, model: 'fixture-realtime', voice: 'alloy' }
    const grants = new Map<string, Record<string, unknown>>()
    const smsGrants = new Map<string, Record<string, unknown>>()
    const dispatchId = randomUUID()
    const reservationId = randomUUID()
    let held: string | null = null
    let receiptSid: string | null = null
    let consumed = false
    const uoaFetch = globalThis.fetch
    t.mock.method(globalThis, 'fetch', async (input: string | URL | Request, init?: RequestInit) => {
      const url = new URL(input instanceof Request ? input.url : String(input))
      const json = (data: unknown) => Response.json(data, { headers: { 'cache-control': 'no-store' } })
      if (url.origin === ledgerOrigin) {
        assert.equal(url.pathname, '/v1/voice/models')
        assert.equal(new Headers(init?.headers).get('x-uoa-delegation'), 'fixture-delegation')
        return json({ protocolVersion: '2', unavailable: [], models: [{ model: model.model, provider: model.provider,
          voices: [{ provider: model.provider, voice: model.voice }], transport: '/v1/voice/openai/session',
          protocolVersion: '2', format: 'audio/pcmu',
          limits: { maxResponses: 20, maxOutputTokens: 1000, maxDurationSeconds: 240 } }] })
      }
      assert.equal(url.origin, process.env.UOA_BASE_URL)
      const path = url.pathname
      if (path.endsWith(`/teams/${team.externalTeamId}`)) {
        return json({ id: team.externalTeamId, orgId: org.externalOrgId, name: 'Voice fixture team' })
      }
      const body = JSON.parse(String(init?.body ?? '{}'))
      if (path.startsWith('/apps/v1/nessie/phone-profile/')) {
        assert.equal(body.user_id, identity.subject)
        assert.ok(new Headers(init?.headers).get('x-uoa-actor'))
        if (path.endsWith('/set')) profile = { number: null, pendingNumber: body.number, verifiedAt: null, visibility: 'private' }
        if (path.endsWith('/start')) {
          assert.equal(body.number, profile?.pendingNumber)
          return json({ challengeId, expiresAt, delivery: { number: to, code } })
        }
        if (path.endsWith('/verify')) {
          assert.deepEqual([body.challengeId, body.code], [challengeId, writtenCode])
          profile = { number: to, pendingNumber: null, verifiedAt: new Date().toISOString(), visibility: 'private' }
        }
        if (path.endsWith('/visibility')) {
          assert.ok(profile?.verifiedAt)
          profile.visibility = body.visibility
        }
        if (path.endsWith('/remove')) profile = null
        return json({ phone: profile })
      }
      if (!path.startsWith('/billing/')) return uoaFetch(input, init)
      if (path === BILLING_SMS_PATHS.quote) return json({ id: 'fixture-sms-quote', amount: '0.5', currency: 'GBP',
        expires_at: expiresAt, rate_basis: 'maximum_mobile_carrier', scope: { organisation_id: identity.organizationId,
          number_type: 'mobile', country: 'GB', direction: 'outbound', destination: to, carrier: null, mcc: null, mnc: null } })
      if (path === BILLING_SMS_PATHS.reserve || path === BILLING_SMS_PATHS.claim || path === BILLING_SMS_PATHS.receipt) {
        assert.equal(body.dispatch_id, challengeId)
        const state = path === BILLING_SMS_PATHS.reserve ? 'reserved'
          : path === BILLING_SMS_PATHS.claim ? 'dispatching' : 'settled'
        return json({ dispatch_id: challengeId, reservation_id: 'fixture-sms-reservation', state,
          dispatch_token: state === 'dispatching' ? 'fixture-sms-claim' : null, reserved_credits: '1',
          consumed_credits: state === 'settled' ? '0.5' : null, message_sid: state === 'settled' ? smsSid : null })
      }
      if (path === BILLING_SMS_PATHS.standingHold || path === BILLING_SMS_PATHS.standingStatus) {
        assert.equal(body.number_id, acquisition.id)
        assert.equal(body.allocation_id, allocation.id)
        if (path === BILLING_SMS_PATHS.standingHold) {
          assert.ok(new Headers(init?.headers).get('x-uoa-actor'))
          held = body.reserve_credits
        }
        return json({ id: 'fixture-hold', number_id: acquisition.id, allocation_id: allocation.id,
          state: 'active', reserved_credits: held })
      }
      if (path === BILLING_SMS_PATHS.grant) {
        const grant = { id: body.idempotency_key, number_id: body.number_id, allocation_id: body.allocation_id,
          delegate_id: body.delegate_id, max_segments: body.max_segments, state: 'active' }
        smsGrants.set(grant.id, grant)
        return json(grant)
      }
      if (path === BILLING_SMS_PATHS.grantRead) return json(smsGrants.get(body.grant_id))
      if (path === BILLING_VOICE_PATHS.grant) {
        assert.ok(new Headers(init?.headers).get('x-uoa-actor'))
        assert.equal(body.delegate_id, agent.id)
        const grant = { id: randomUUID(), number_id: body.number_id, allocation_id: body.allocation_id,
          delegate_id: body.delegate_id, direction: body.direction, purpose: body.purpose,
          max_duration_seconds: body.max_duration_seconds, max_concurrent_calls: body.max_concurrent_calls,
          destinations: body.destinations, state: 'active', billing_origin: null }
        grants.set(grant.id, grant)
        return json(grant)
      }
      if (path === BILLING_VOICE_PATHS.grantRead) {
        const grant = grants.get(body.grant_id)
        assert.ok(grant)
        return json({ ...grant, billing_origin: { subject: identity.subject, token_version: identity.tokenVersion,
          organisation_id: org.id, team_id: team.id, expires_at: new Date(Date.now() + 30_000).toISOString() } })
      }
      if (path === BILLING_VOICE_PATHS.quote) return json({ id: 'fixture-price', grant_id: body.grant_id,
        from, to, direction: 'outbound', max_duration_seconds: body.max_duration_seconds, reserved_credits: '2',
        expires_at: new Date(Date.now() + 60_000).toISOString(), stream_tariff: { currency: 'USD',
          price_per_minute: '0.2', customer_price_per_minute: '0.4', max_streams: 1, rounding_seconds: 60,
          disclosure_version: 'fixture', basis: 'nessie_duration_rounded_minute' } })
      assert.equal(body.dispatch_id, dispatchId)
      if (path === BILLING_VOICE_PATHS.claim) claimed = true
      if (path === BILLING_VOICE_PATHS.receipt) {
        receiptSid = body.call_sid
        consumed = carrierStatus === 'completed'
      }
      assert.ok([BILLING_VOICE_PATHS.reserve, BILLING_VOICE_PATHS.claim, BILLING_VOICE_PATHS.receipt,
        BILLING_VOICE_PATHS.read].some(value => value === path), path)
      return json({ reservation_id: reservationId, dispatch_id: dispatchId, dispatch_token: claimed ? 'fixture-token' : null,
        state: consumed ? 'settled' : claimed ? 'dispatching' : 'reserved', reserved_credits: '2',
        consumed_credits: consumed ? '0.4' : null, call_sid: receiptSid, max_duration_seconds: 240,
        claim_expires_at: new Date(Date.now() + 60_000).toISOString() })
    })
    const authorize: RouteDeps['authorizeUoa'] = (id, session) => authorizeUoaRequest(id, session,
      { assuranceResolver: f.deps.assuranceResolver })
    const { token } = await mintAgentAccessCredential(prisma, {
      label: 'Paid telephone fixture', organizationId: org.id, teamId: team.id, projectId: team.projectId,
      userId: f.people[0]!.id, uoaIdentity: identity,
      scopes: ['clients_read', 'clients_write', 'clients_send', 'agents_read', 'agents_write'],
    }, authorize)
    const { token: limited } = await mintAgentAccessCredential(prisma, {
      label: 'Telephone fixture without phone or agent scopes', organizationId: org.id, teamId: team.id,
      projectId: team.projectId, userId: f.people[0]!.id, uoaIdentity: identity, scopes: ['boards_read'],
    }, authorize)
    const { token: canEditClients } = await mintAgentAccessCredential(prisma, {
      label: 'Clients editor without SMS spend', organizationId: org.id, teamId: team.id,
      projectId: team.projectId, userId: f.people[0]!.id, uoaIdentity: identity, scopes: ['clients_write'],
    }, authorize)
    const deps = {
      prisma, config: { mode: 'local', api: { publicUrl: 'https://sms-api.example.test', rateLimit: {
        telephoneVerificationIp: { max: 20, windowMs: 60_000 },
        telephoneVerificationAccount: { max: 2, windowMs: 60_000 },
      } } }, authorizeUoa: authorize,
      rateLimiter: createRateLimiter(prisma), humanAuthority: f.deps.humanAuthority,
      uoaAssuranceResolver: f.deps.assuranceResolver, requireActorContext: () => proof.actor,
      requireUserActor: () => true, isProjectAccessibleToActor: async () => false,
      isAgentAccessibleToActor: (...args: Parameters<RouteDeps['isAgentAccessibleToActor']>) =>
        isAgentAccessibleToActor(prisma, ...args),
      ledgerIdentity: { requestHeaders: async () => ({
        'x-uoa-delegation': 'fixture-delegation', 'x-nessie-context': 'fixture-context',
      }) },
    } as unknown as RouteDeps
    app.addHook('preHandler', async (request, reply) => {
      if (request.url !== '/mcp') return
      const result = await verifyAgentAccessCredential(prisma, request.headers.authorization?.slice(7) ?? '', authorize)
      if (!result.ok) return reply.code(401).send({ code: result.code })
      request.agentCredential = result.credential
      request.actorContext = result.actorContext
    })
    const resolveTelephoneModel = async () => model
    registerPhoneCallRoutes(app, deps, sms, resolveTelephoneModel)
    registerTelephoneProfileRoutes(app, deps, sms)
    registerAgentTelephoneVoiceRoutes(app, deps)
    registerSmsTeamAgentRoutes(app, smsAdministrationContext(deps, sms))
    registerMcpEndpointRoutes(app, deps, undefined, { numberAdministration: { deps, sms, resolveTelephoneModel } } as McpClientsRuntime)
    const origin = await app.listen({ host: '127.0.0.1', port: Number(process.env.NESSIE_API_PORT ?? 0) })
    assert.equal((await loopbackFetch(`${origin}/health`)).status, 200)
    const invoke = async (name: string, args: Record<string, unknown>, bearer = token) => {
      const response = await loopbackFetch(`${origin}/mcp`, {
        method: 'POST', headers: { authorization: `Bearer ${bearer}`, accept: 'application/json, text/event-stream',
          'content-type': 'application/json', 'mcp-protocol-version': '2025-06-18' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call',
          params: { name: `nessie_${name.startsWith('agent_') ? '' : 'clients_'}${name}`, arguments: args } }),
        signal: AbortSignal.timeout(10_000),
      })
      const text = await response.text()
      assert.equal(response.status, 200, text)
      const data = text.split('\n').find(line => line.startsWith('data: '))
      assert.ok(data, text)
      return JSON.parse(JSON.parse(data.slice(6)).result.content[0].text)
    }
    const numberId = number.id
    assert.deepEqual(await invoke('sms_number_assignment_set', {
      action: 'voice_agent', numberId, agentId: agent.id, revision: 0, allowed: true,
    }), { id: numberId })
    const prepaidInput = { action: 'set', numberId, revision: 1, idempotencyKey: randomUUID(),
      reserveCredits: '20', authorizeAgent: false }
    assert.equal((await invoke('sms_number_prepaid_write', prepaidInput, canEditClients)).scope, 'clients_send')
    assert.equal(held, null)
    const prepaid = await invoke('sms_number_prepaid_write', prepaidInput)
    assert.equal(prepaid.state, 'active', JSON.stringify(prepaid))
    const prepaidRead = { mode: 'prepaid', numberId }
    const balance = await invoke('sms_number_get', prepaidRead)
    assert.equal(balance.reservedCredits, '20')
    const browserBalance = await loopbackFetch(`${origin}/api/v1/comms/sms-administration/teams/${team.id}/numbers/${numberId}/prepaid`)
    assert.equal(browserBalance.status, 200)
    assert.deepEqual((await browserBalance.json()).data, balance)
    const input = { numberId, to, idempotencyKey: dispatchId }
    assert.equal((await invoke('phone_call_place', { ...input, to: '+12025550108' })).code, 'VOICE_DOMESTIC_ONLY')
    assert.deepEqual(await invoke('phone_call_place', input), { id: dispatchId, state: 'accepted' })
    assert.deepEqual(await invoke('phone_call_place', input), { id: dispatchId, state: 'accepted' })
    assert.equal(dialled, 1)
    assert.equal((await invoke('phone_call_control', {
      action: 'transfer', callId: dispatchId, to: '+447700900457', idempotencyKey: randomUUID(),
    })).code, 'VOICE_CALL_NOT_CONNECTED')
    const history = await invoke('phone_call_history_get', { callId: dispatchId })
    assert.equal(history.id, dispatchId)
    const browserHistory = await loopbackFetch(`${origin}/api/v1/comms/voice/telephone/calls/${dispatchId}/history`)
    assert.equal(browserHistory.status, 200)
    assert.deepEqual(await browserHistory.json(), history)
    assert.deepEqual(await invoke('phone_call_control', { action: 'end', callId: dispatchId }),
      { id: dispatchId, status: 'completed' })
    const ended = (await invoke('phone_call_list', {})).calls[0]
    assert.equal(ended.status, 'completed')
    assert.equal(ended.consumedCredits, '0.4')
    t.diagnostic('Configured the voice responder, read back 20 reserved credits and placed and ended one paid fixture call.')

    const voicePath = `/api/v1/agents/${agent.id}/telephone-voice`
    const profilePath = '/api/v1/comms/voice/telephone/profile'
    const browser = async (path: string, init?: RequestInit) => {
      const response = await loopbackFetch(origin + path, init)
      const raw = await response.text()
      assert.equal(response.status, 200, raw)
      return JSON.parse(raw).data
    }
    const selectVoice = { agentId: agent.id, ...model, enabled: true }
    const readVoice = { agentId: agent.id, aspect: 'telephone_voice' }
    const setProfile = { action: 'set', number: to }
    const verifyProfile = { action: 'verification_start', number: to }
    const shareProfile = { action: 'visibility_set', visibility: 'team' }
    const removeProfile = { action: 'remove' }
    for (const [name, scope, args] of [
      ['agent_telephone_models_list', 'agents_read', {}],
      ['agent_config_get', 'agents_read', readVoice],
      ['agent_telephone_voice_set', 'agents_write', selectVoice],
      ['telephone_profile_get', 'clients_read', {}],
      ['telephone_profile_write', 'clients_write', setProfile],
      ['telephone_profile_write', 'clients_send', verifyProfile],
      ['telephone_profile_write', 'clients_write', shareProfile],
      ['telephone_profile_write', 'clients_write', removeProfile],
    ] as const) assert.equal((await invoke(name, args, limited)).scope, scope, name)

    assert.deepEqual(await invoke('agent_telephone_models_list', {}), await browser('/api/v1/agents/voice/telephone/models'))
    assert.equal((await invoke('agent_config_get', { ...readVoice, agentId: randomUUID() })).code, 'AGENT_NOT_FOUND')
    assert.equal((await invoke('agent_telephone_voice_set', { ...selectVoice, voice: 'invalid' })).code, 'VOICE_MODEL_UNAVAILABLE')
    assert.equal((await invoke('agent_telephone_voice_set', selectVoice)).enabled, true)
    assert.deepEqual(await invoke('agent_config_get', readVoice), await browser(voicePath))
    assert.equal((await browser(voicePath)).voice, model.voice)
    const disabled = { agentId: agent.id, enabled: false, provider: null, model: null, voice: null }
    assert.equal((await invoke('agent_telephone_voice_set', disabled)).enabled, false)
    assert.equal((await browser(voicePath)).enabled, false)

    await prisma.smsNumber.update({ where: { id: numberId }, data: {
      status: 'active', registrationReady: true, routingReady: true, serviceSid, destinations: ['GB'],
    } })
    assert.deepEqual(await invoke('telephone_profile_get', {}), await browser(profilePath))
    assert.equal((await invoke('telephone_profile_write', verifyProfile, canEditClients)).scope, 'clients_send')
    const verification = await invoke('telephone_profile_write', verifyProfile)
    assert.deepEqual(verification, {
      verificationUrl: `http://localhost:5761/settings/profile#telephoneChallenge=${challengeId}`, expiresAt,
    })
    assert.equal(writtenCode, code)
    assert.deepEqual(await invoke('telephone_profile_get', {}), await browser(profilePath))
    assert.equal((await browser(profilePath)).phone.pendingNumber, to)
    await browser(`${profilePath}/verify`, { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ challengeId, code: writtenCode }) })
    assert.equal((await invoke('telephone_profile_write', verifyProfile)).code, 'RATE_LIMITED')
    assert.equal((await invoke('telephone_profile_write', shareProfile)).phone.visibility, 'team')
    assert.equal((await browser(profilePath)).phone.visibility, 'team')
    assert.deepEqual(await invoke('telephone_profile_write', removeProfile), { phone: null })
    assert.deepEqual(await browser(profilePath), { phone: null, canVerify: false })
    await invoke('telephone_profile_write', setProfile)
    const saved = (await browser(profilePath)).phone
    assert.ok(saved && [saved.number, saved.pendingNumber].includes(to), JSON.stringify(saved))
    assert.deepEqual(await invoke('telephone_profile_write', removeProfile), { phone: null })
    t.diagnostic('Verified paired telephone operations and scope refusals, Profile code admission, and browser API readback.')

    const { revision } = await prisma.smsNumber.findUniqueOrThrow({ where: { id: numberId } })
    const responder = { action: 'sms_agent', numberId, agentId: agent.id, revision, mode: 'draft', prepaidConsent: true }
    assert.equal((await invoke('sms_number_assignment_set', responder, canEditClients)).scope, 'clients_send')
    assert.deepEqual(await invoke('sms_number_assignment_set', responder), { id: numberId })
    assert.equal((await invoke('sms_number_get', prepaidRead)).outgoing, 'active')
  })
