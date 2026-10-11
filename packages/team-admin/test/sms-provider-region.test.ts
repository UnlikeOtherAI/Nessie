import assert from 'node:assert/strict'
import test from 'node:test'
import { createHmac } from 'node:crypto'
import { smsProviderRequest, type SmsProviderContext } from '../src/sms-provider-request.js'
import { assertSmsNumberRegion, configureSmsNumberRegion } from '../src/sms-provider-region.js'
import { smsSendText } from '../src/sms-provider-messaging.js'
import { smsAcquireNumber, smsConfigureNumber, smsReadNumberRouting } from '../src/sms-provider-numbers.js'
import { smsDownloadMedia } from '../src/sms-provider-media.js'
import { smsWebhookAuthToken, verifySmsWebhook } from '../src/sms-provider-webhook.js'
import { resolveCommsSmsRuntime } from '../src/sms-runtime.js'
import type { PrismaClient } from '@prisma/client'

const sid = (prefix: string) => prefix + 'a'.repeat(32)
const provider = (): SmsProviderContext => ({ config: {
  accountSid: sid('AC'), region: 'ie1', apiKeySid: sid('SK'), apiKeySecret: 'ie1-test',
  webhookAuthToken: 'ie1-hook', us1: { apiKeySid: 'SK' + 'b'.repeat(32), apiKeySecret: 'us1-test',
    webhookAuthToken: 'us1-hook' },
}, fetchImpl: async () => { throw new Error('Unexpected network request') } })
const json = (value: unknown) => new Response(JSON.stringify(value))

test('Ireland messages/services/lookup use only IE1 credentials; provisioning uses explicit US1', async () => {
  const context = provider()
  const cases = [
    ['api-messaging', '/2010-04-01/Accounts/test/Messages.json', 'api.dublin.ie1.twilio.com', true],
    ['messaging', '/v1/Services', 'messaging.dublin.ie1.twilio.com', true],
    ['lookups', '/v2/PhoneNumbers/%2B447700900001', 'lookups.dublin.ie1.twilio.com', true],
    ['api', '/2010-04-01/Accounts/test/AvailablePhoneNumbers/GB/Mobile.json', 'api.twilio.com', false],
    ['numbers', '/v2/RegulatoryCompliance/Bundles', 'numbers.twilio.com', false],
    ['numbers-upload', '/v2/RegulatoryCompliance/SupportingDocuments', 'numbers-upload.twilio.com', false],
    ['pricing', '/v1/PhoneNumbers/Countries/GB', 'pricing.twilio.com', false],
    ['routes', '/v3/PhoneNumbers/%2B447700900001', 'routes.twilio.com', false],
  ] as const
  for (const [host, path, expectedHost, regional] of cases) {
    context.fetchImpl = async (target, init) => {
      assert.equal(new URL(String(target)).hostname, expectedHost)
      const credentials = regional ? context.config : context.config.us1!
      assert.equal(new Headers(init?.headers).get('authorization'), 'Basic ' + Buffer.from(
        `${credentials.apiKeySid}:${credentials.apiKeySecret}`).toString('base64'))
      assert.equal(init?.redirect, 'error')
      return json({})
    }
    await smsProviderRequest(context, host, path)
  }
  context.config.us1!.apiKeySid = context.config.apiKeySid
  await assert.rejects(smsProviderRequest(context, 'pricing', '/v1/PhoneNumbers/Countries/GB'),
    { code: 'REGIONAL_CREDENTIALS_REUSED' })
  delete context.config.us1
  await assert.rejects(smsProviderRequest(context, 'pricing', '/v1/PhoneNumbers/Countries/GB'),
    { code: 'US1_CONTROL_PLANE_UNCONFIGURED' })
  await assert.rejects(smsProviderRequest(provider(), 'api', '/2010-04-01/Accounts/test/Messages.json',
    { method: 'POST' }), { code: 'REGION_ROUTE_INVALID' })
})

test('failed Ireland message dispatch never retries through US1', async () => {
  const context = provider(), hosts: string[] = []
  context.fetchImpl = async (target) => { hosts.push(new URL(String(target)).hostname); throw new Error('timeout') }
  await assert.rejects(smsSendText(context, { from: '+447700900001', to: '+447700900002', text: 'hello',
    statusCallback: 'https://example.com/status', serviceSid: sid('MG') }), { code: 'TRANSPORT_UNAVAILABLE' })
  assert.deepEqual(hosts, ['api.dublin.ie1.twilio.com'])
})

test('region transition sets only messaging region and requires exact readback before readiness', async () => {
  const context = provider(), methods: string[] = []
  let region = 'us1'
  context.fetchImpl = async (target, init) => {
    assert.equal(new URL(String(target)).hostname, 'routes.twilio.com')
    methods.push(init?.method ?? 'GET')
    if (init?.method === 'POST') {
      assert.deepEqual([...new URLSearchParams(String(init.body))], [['messagingRegion', 'ie1']])
      region = 'ie1'
    }
    return json({ phoneNumber: '+447700900001', messagingRegion: region })
  }
  await configureSmsNumberRegion(context, '+447700900001', false)
  assert.deepEqual(methods, ['GET', 'POST', 'GET'])
  methods.length = 0
  await configureSmsNumberRegion(context, '+447700900001', true)
  assert.deepEqual(methods, ['GET'])
  region = 'us1'
  await assert.rejects(configureSmsNumberRegion(context, '+447700900001', true),
    { code: 'SMS_REGION_MIGRATION_REQUIRED' })
  await assert.rejects(assertSmsNumberRegion(context, '+447700900001'), { code: 'SMS_REGION_UNVERIFIED' })
})

test('Ireland purchase has no US inbound callback and +1/MMS are refused before network', async () => {
  const context = provider()
  context.fetchImpl = async (target, init) => {
    assert.equal(new URL(String(target)).hostname, 'api.twilio.com')
    assert.equal(new URLSearchParams(String(init?.body)).has('SmsUrl'), false)
    return json({ sid: sid('PN'), account_sid: sid('AC'), phone_number: '+447700900001' })
  }
  await smsAcquireNumber(context, { number: '+447700900001', operationId: 'test', bundleSid: null,
    inboundUrl: 'https://example.com/inbound' })
  context.fetchImpl = async () => { assert.fail('Unsupported IE1 operation must not reach a network') }
  await assert.rejects(smsAcquireNumber(context, { number: '+12025550123', operationId: 'test',
    bundleSid: null, inboundUrl: 'https://example.com/inbound' }), { code: 'IE1_NUMBER_UNSUPPORTED' })
  await assert.rejects(smsSendText(context, { from: '+447700900001', to: '+12025550123', text: 'hello',
    serviceSid: sid('MG'), statusCallback: 'https://example.com/status' }), { code: 'IE1_NUMBER_UNSUPPORTED' })
  await assert.rejects(smsDownloadMedia(context, { messageSid: sid('MM'), mediaSid: sid('ME'), maxBytes: 100 }))
})

test('SMS and regulatory webhooks select their own regional token without accepting the other', () => {
  const config = provider().config, publicUrl = 'https://example.com/callback', fields = { Body: 'hi' }
  for (const kind of ['inbound', 'status', 'regulatory'] as const) {
    const expected = kind === 'regulatory' ? 'us1-hook' : 'ie1-hook'
    const authToken = smsWebhookAuthToken(config, kind)
    assert.equal(authToken, expected)
    const signature = createHmac('sha1', expected).update(publicUrl + 'Bodyhi').digest('base64')
    assert.equal(verifySmsWebhook({ authToken, publicUrl, fields, signature }), true)
    assert.equal(verifySmsWebhook({ authToken: expected === 'us1-hook' ? 'ie1-hook' : 'us1-hook',
      publicUrl, fields, signature }), false)
  }
})

test('runtime requires complete separate US1 configuration for Ireland and refuses unknown regions', () => {
  const config = provider().config, warnings: string[] = []
  const env: Record<string, string> = { TWILIO_REGION: 'ie1', TWILIO_ACCOUNT_SID: config.accountSid,
    TWILIO_API_KEY_SID: config.apiKeySid, TWILIO_API_KEY_SECRET: config.apiKeySecret,
    TWILIO_AUTH_TOKEN: config.webhookAuthToken, NESSIE_SMS_PUBLIC_ORIGIN: 'https://example.com' }
  const resolve = () => resolveCommsSmsRuntime({ prisma: {} as PrismaClient, env,
    warn: (message) => warnings.push(message) })
  assert.equal(resolve(), null)
  Object.assign(env, { TWILIO_US1_API_KEY_SID: config.us1!.apiKeySid,
    TWILIO_US1_API_KEY_SECRET: config.us1!.apiKeySecret, TWILIO_US1_AUTH_TOKEN: config.us1!.webhookAuthToken })
  assert.equal(resolve()?.provider.config.region, 'ie1')
  env.TWILIO_US1_API_KEY_SID = config.apiKeySid
  assert.equal(resolve(), null)
  env.TWILIO_REGION = 'unknown'
  assert.equal(resolve(), null)
  assert.equal(warnings.length, 3)
})


test('number webhook writes and reads are regional while region readback uses US1', async () => {
  const context = provider(), calls: string[] = []
  context.fetchImpl = async (target, init) => {
    const url = new URL(String(target))
    calls.push(url.hostname)
    if (url.hostname === 'routes.twilio.com') return json({ phoneNumber: '+447700900001', messagingRegion: 'ie1' })
    assert.equal(url.hostname, 'api.dublin.ie1.twilio.com')
    if (init?.method === 'POST') assert.deepEqual([...new URLSearchParams(String(init.body))],
      [['SmsUrl', 'https://example.com/inbound'], ['SmsMethod', 'POST']])
    return json({ sid: sid('PN'), account_sid: sid('AC'), phone_number: '+447700900001',
      sms_url: 'https://example.com/inbound', sms_method: 'POST' })
  }
  await smsConfigureNumber(context, sid('PN'), 'https://example.com/inbound')
  await smsReadNumberRouting(context, sid('PN'))
  assert.deepEqual(calls, ['api.dublin.ie1.twilio.com', 'api.dublin.ie1.twilio.com', 'routes.twilio.com'])
})

test('missing regional configuration is set, but delayed readback never establishes readiness', async () => {
  const context = provider(), methods: string[] = []
  context.fetchImpl = async (_target, init) => {
    methods.push(init?.method ?? 'GET')
    if (methods.length === 1) return new Response(JSON.stringify({ code: 20404 }), { status: 404 })
    return json({ phoneNumber: '+447700900001', messagingRegion: init?.method === 'POST' ? 'ie1' : 'us1' })
  }
  await assert.rejects(configureSmsNumberRegion(context, '+447700900001', false),
    { code: 'SMS_REGION_UNVERIFIED' })
  assert.deepEqual(methods, ['GET', 'POST', 'GET'])
})
