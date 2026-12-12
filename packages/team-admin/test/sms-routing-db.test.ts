import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { withSmsNumber } from './sms-domain-support.js'
import { allocateSmsNumber } from '../src/sms-number-allocation.js'
import { configureSmsNumberRouting, resumeSmsNumberRouting } from '../src/sms-number-routing.js'
import { recoverSmsNumberRouting } from '../src/sms-routing-recovery.js'

if (!process.env.DATABASE_URL) throw new Error('SMS service tests require DATABASE_URL; refusing silent skip')
test('routing resumes lost service receipt and definite membership failure without duplicate service; readiness stays independent', async () => withSmsNumber(async (f) => {
  f.deps.noBundleRequired = async () => true // Explicit verified-rule dependency for this injected provider fixture.
  await allocateSmsNumber(f.deps, f.actor, { numberId: f.number.id, revision: 0,
    teamId: f.teams[0]!.id, name: 'SMS', description: '' })
  await f.prisma.smsNumber.update({ where: { id: f.number.id }, data: { serviceSid: null } })
  const serviceSid = 'MG' + randomUUID().replaceAll('-', '')
  let service: Record<string, unknown> | null = null, creates = 0, membership = false, membershipFails = true
  let url: string | null = null
  const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status })
  f.deps.provider.fetchImpl = async (target, init) => {
    const requestUrl = new URL(String(target)), fields = new URLSearchParams(String(init?.body))
    const path = requestUrl.pathname, post = init?.method === 'POST'
    if (path === '/v1/Services' && post) {
      creates += 1
      service = { sid: serviceSid, account_sid: f.number.accountSid, friendly_name: fields.get('FriendlyName'),
        use_inbound_webhook_on_number: true, smart_encoding: false, validity_period: 36000 }
      throw new DOMException('Injected response loss', 'AbortError')
    }
    if (path === '/v1/Services') return json({ services: service ? [service] : [], meta: { next_page_url: null } })
    if (path === `/v1/Services/${serviceSid}`) return json(service)
    const member = { sid: f.number.providerSid, service_sid: serviceSid, account_sid: f.number.accountSid,
      phone_number: f.number.number }
    if (path === `/v1/Services/${serviceSid}/PhoneNumbers` && post) {
      if (membershipFails) { membershipFails = false; return json({ code: 20001 }, 400) }
      membership = true; return json(member)
    }
    if (path === `/v1/Services/${serviceSid}/PhoneNumbers/${f.number.providerSid}`) {
      return membership ? json(member) : json({ code: 20404 }, 404)
    }
    if (path.endsWith(`/IncomingPhoneNumbers/${f.number.providerSid}.json`)) {
      if (post) url = fields.get('SmsUrl')
      return json({ sid: f.number.providerSid, account_sid: f.number.accountSid, phone_number: f.number.number,
        sms_url: url, sms_method: url ? 'POST' : null })
    }
    throw new Error(`Unexpected injected provider resource: ${path}`)
  }
  assert.equal((await configureSmsNumberRouting(f.deps, f.actor, {
    numberId: f.number.id, revision: 1, idempotencyKey: randomUUID() })).state, 'uncertain')
  const operation = await f.prisma.smsOperation.findFirstOrThrow({ where: { numberId: f.number.id, kind: 'routing' } })
  await assert.rejects(resumeSmsNumberRouting(f.deps, f.actor, operation.id), { code: 'TWILIO_20001' })
  assert.equal((await recoverSmsNumberRouting(f.deps, operation.id)).state, 'succeeded')
  assert.equal(creates, 1)
  const number = await f.prisma.smsNumber.findUniqueOrThrow({ where: { id: f.number.id } })
  assert.equal(number.routingReady, true)
  assert.equal(number.registrationReady, false)
  assert.equal(number.status, 'setup')
}))

test('automatic routing completion refuses an edited or reallocated number before contacting the provider', async () => withSmsNumber(async (f) => {
  await allocateSmsNumber(f.deps, f.actor, { numberId: f.number.id, revision: 0,
    teamId: f.teams[0]!.id, name: 'SMS', description: '' })
  const operation = await f.prisma.smsOperation.create({ data: { organizationId: f.organizationId,
    numberId: f.number.id, actorUserId: f.actor.userId, kind: 'routing', state: 'uncertain', key: randomUUID(),
    input: { numberId: f.number.id, revision: 0, idempotencyKey: randomUUID() } } })
  let calls = 0
  f.deps.provider.fetchImpl = async () => { calls++; throw new Error('must not call provider') }
  await assert.rejects(recoverSmsNumberRouting(f.deps, operation.id), { code: 'FORBIDDEN' })
  assert.equal(calls, 0)
}))


test('region response loss before service creation leaves number inactive and allows a safe fresh attempt', async () => withSmsNumber(async (f) => {
  f.deps.noBundleRequired = async () => true
  await allocateSmsNumber(f.deps, f.actor, { numberId: f.number.id, revision: 0,
    teamId: f.teams[0]!.id, name: 'SMS', description: '' })
  await f.prisma.smsNumber.update({ where: { id: f.number.id }, data: { serviceSid: null } })
  Object.assign(f.deps.provider.config, { region: 'ie1', us1: { apiKeySid: 'SK' + 'c'.repeat(32),
    apiKeySecret: 'test-only-key', webhookAuthToken: 'test-only-token' } })
  let region = 'us1', regionWrites = 0, serviceCreates = 0
  f.deps.provider.fetchImpl = async (target, init) => {
    const url = new URL(String(target))
    if (url.hostname === 'routes.twilio.com') {
      if (init?.method === 'POST') {
        regionWrites++; region = 'ie1'
        throw new Error('region response loss')
      }
      return new Response(JSON.stringify({ phoneNumber: f.number.number, messagingRegion: region }))
    }
    if (url.pathname === '/v1/Services') {
      serviceCreates++
      return new Response(JSON.stringify({ code: 20001 }), { status: 400 })
    }
    throw new Error('unexpected provider call')
  }
  const route = () => configureSmsNumberRouting(f.deps, f.actor, {
    numberId: f.number.id, revision: 1, idempotencyKey: randomUUID() })
  assert.equal((await route()).state, 'failed')
  assert.equal(serviceCreates, 0)
  assert.equal((await f.prisma.smsNumber.findUniqueOrThrow({ where: { id: f.number.id } })).routingReady, false)
  assert.equal((await route()).state, 'failed')
  assert.equal(regionWrites, 1)
  assert.equal(serviceCreates, 1)
}))
