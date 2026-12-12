import assert from 'node:assert/strict'
import test from 'node:test'
import { twilioControlVoiceCall, twilioCreateVoiceCall, twilioReadVoiceCall,
  twilioLimitVoiceCall, twilioReadVoiceChildren } from '../src/voice-provider-calls.js'
import { twilioSetVoiceWebhook } from '../src/voice-provider-number.js'
import { SmsProviderError, type SmsProviderContext } from '../src/sms-provider-request.js'

const accountSid = `AC${'a'.repeat(32)}`
const callSid = `CA${'b'.repeat(32)}`
const from = '+447700900123', to = '+447700900456'
const call = { sid: callSid, account_sid: accountSid, from, to, status: 'queued' }
const provider = (fetchImpl: SmsProviderContext['fetchImpl']): SmsProviderContext => ({
  config: { accountSid, region: 'ie1', apiKeySid: `SK${'c'.repeat(32)}`,
    apiKeySecret: 'test-regional-key', webhookAuthToken: 'test-token',
    us1: { apiKeySid: `SK${'d'.repeat(32)}`, apiKeySecret: 'test-global-key',
      webhookAuthToken: 'test-global-token' } }, fetchImpl,
})

const request = { from, to, publicOrigin: 'https://api.nessie.works',
  answerUrl: 'https://api.nessie.works/api/voice/telephone/answer?callId=123e4567-e89b-12d3-a456-426614174000',
  statusUrl: 'https://api.nessie.works/api/voice/telephone/status?callId=123e4567-e89b-12d3-a456-426614174000',
  timeoutSeconds: 20, maxDurationSeconds: 900 }

test('voice create uses Ireland credentials, fixed callbacks and no recording', async () => {
  const context = provider(async (url, init) => {
    assert.equal(String(url), `https://api.dublin.ie1.twilio.com/2010-04-01/Accounts/${accountSid}/Calls.json`)
    assert.equal(new Headers(init?.headers).get('Authorization'),
      'Basic ' + Buffer.from(`${context.config.apiKeySid}:test-regional-key`).toString('base64'))
    const fields = new URLSearchParams(String(init?.body))
    assert.equal(fields.get('From'), from)
    assert.equal(fields.get('To'), to)
    assert.equal(fields.get('Record'), 'false')
    assert.equal(fields.get('StatusCallbackEvent'), 'initiated ringing answered completed')
    assert.equal(fields.get('TimeLimit'), '900')
    assert.equal(fields.get('Url'), request.answerUrl)
    return new Response(JSON.stringify(call), { status: 201 })
  })
  assert.equal((await twilioCreateVoiceCall(context, request)).sid, callSid)
})

test('voice create passes the prepaid duration through without a ceiling of its own', async () => {
  const context = provider(async (_url, init) => {
    assert.equal(new URLSearchParams(String(init?.body)).get('TimeLimit'), '7200')
    return new Response(JSON.stringify(call), { status: 201 })
  })
  assert.equal((await twilioCreateVoiceCall(context, { ...request, maxDurationSeconds: 7200 })).sid, callSid)
  await assert.rejects(twilioCreateVoiceCall(context, { ...request, maxDurationSeconds: 0 }))
  await assert.rejects(twilioCreateVoiceCall(context, { ...request, maxDurationSeconds: 14_401 }))
})

test('voice create rejects foreign callbacks before dialing and mismatched receipts as uncertain', async () => {
  const context = provider(async () => new Response(JSON.stringify({ ...call, to: '+447700900999' }),
    { status: 201 }))
  await assert.rejects(twilioCreateVoiceCall(context, { ...request,
    statusUrl: 'https://other.example/api/voice/telephone/status?callId=123e4567-e89b-12d3-a456-426614174000' }))
  await assert.rejects(twilioCreateVoiceCall(context, request),
    (error: unknown) => error instanceof SmsProviderError && error.uncertain)
})

test('uncertain create is read by CallSid, while end changes only the admitted call', async () => {
  const context = provider(async (url, init) => {
    assert.ok(String(url).endsWith(`/Calls/${callSid}.json`))
    if (init?.method === 'POST') {
      assert.equal(new URLSearchParams(String(init.body)).get('Status'), 'completed')
    }
    return new Response(JSON.stringify(call), { status: 200 })
  })
  assert.equal((await twilioReadVoiceCall(context, callSid)).sid, callSid)
  assert.equal((await twilioControlVoiceCall(context, { sid: callSid, action: 'end',
    publicOrigin: request.publicOrigin })).sid, callSid)
})

test('voice webhook setup changes only voice fields and can clear its own route', async () => {
  const sid = `PN${'e'.repeat(32)}`
  const smsUrl = 'https://api.nessie.works/api/v1/comms/sms/inbound'
  const voiceUrl = 'https://api.nessie.works/api/voice/telephone/incoming'
  let activeUrl: string | null = null
  const context = provider(async (address, init) => {
    assert.equal(String(address),
      `https://api.dublin.ie1.twilio.com/2010-04-01/Accounts/${accountSid}/IncomingPhoneNumbers/${sid}.json`)
    if (init?.method === 'POST') {
      const fields = new URLSearchParams(String(init.body))
      assert.equal(fields.get('SmsUrl'), null)
      assert.equal(fields.get('SmsMethod'), null)
      assert.equal(fields.get('VoiceMethod'), 'POST')
      activeUrl = fields.get('VoiceUrl') || null
    }
    return new Response(JSON.stringify({ sid, account_sid: accountSid, phone_number: from,
      capabilities: { voice: true }, voice_url: activeUrl, voice_method: 'POST',
      voice_application_sid: null, trunk_sid: null, sms_url: smsUrl, sms_method: 'POST' }))
  })
  assert.equal((await twilioSetVoiceWebhook(context,
    { sid, phoneNumber: from, url: voiceUrl, enabled: true })).voice_url, voiceUrl)
  assert.equal((await twilioSetVoiceWebhook(context,
    { sid, phoneNumber: from, url: voiceUrl, enabled: false })).voice_url, null)
})

test('a calls-only line routes incoming calls to its Dublin webhook without configuring SMS', async () => {
  const sid = `PN${'e'.repeat(32)}`
  const url = 'https://api.nessie.works/api/voice/telephone/incoming'
  let voiceUrl = 'https://demo.twilio.com/welcome/voice/', region = 'us1', regionWrites = 0, regionReads = 0
  const context = provider(async (address, init) => {
    const fields = new URLSearchParams(String(init?.body))
    if (String(address) === `https://routes.twilio.com/v3/PhoneNumbers/${encodeURIComponent(from)}`) {
      assert.equal(voiceUrl, url)
      if (init?.method === 'POST') {
        assert.deepEqual([...fields], [['voiceRegion', 'ie1']])
        regionWrites++
        region = 'ie1'
      } else regionReads++
      return Response.json({ phoneNumber: from, voiceRegion: region, messagingRegion: 'us1' })
    }
    if (String(address) === `https://api.twilio.com/2010-04-01/Accounts/${accountSid}/IncomingPhoneNumbers/${sid}.json`) {
      assert.equal(init?.method, 'GET')
      return Response.json({ sid, account_sid: accountSid, phone_number: from, capabilities: { voice: true },
        voice_url: 'https://demo.twilio.com/welcome/voice/' })
    }
    assert.equal(String(address),
      `https://api.dublin.ie1.twilio.com/2010-04-01/Accounts/${accountSid}/IncomingPhoneNumbers/${sid}.json`)
    if (init?.method === 'POST') {
      assert.deepEqual([...fields], [['VoiceUrl', url], ['VoiceMethod', 'POST']])
      voiceUrl = url
    }
    return Response.json({ sid, account_sid: accountSid, phone_number: from, capabilities: { voice: true, sms: false },
      voice_url: voiceUrl, voice_method: 'POST', sms_url: '' })
  })
  const input = { sid, phoneNumber: from, url, enabled: true, voiceOnly: true }
  assert.equal((await twilioSetVoiceWebhook(context, input)).voice_url, url)
  assert.equal((await twilioSetVoiceWebhook(context, input)).voice_url, url)
  assert.equal(regionWrites, 1)
  assert.equal(regionReads, 3)
})

test('voice webhook setup refuses foreign call routing', async () => {
  const sid = `PN${'e'.repeat(32)}`
  let writes = 0
  const context = provider(async (_address, init) => {
    if (init?.method === 'POST') writes += 1
    return new Response(JSON.stringify({ sid, account_sid: accountSid, phone_number: from,
      capabilities: { voice: true }, voice_url: 'https://other.example/answer',
      voice_method: 'POST', voice_application_sid: null, trunk_sid: null,
      sms_url: null, sms_method: 'POST' }))
  })
  await assert.rejects(twilioSetVoiceWebhook(context, { sid, phoneNumber: from,
    url: 'https://api.nessie.works/api/voice/telephone/incoming', enabled: true }),
  (error: unknown) => error instanceof SmsProviderError && error.code === 'VOICE_ROUTING_OWNED_ELSEWHERE')
  assert.equal(writes, 0)
})


test('active call duration update is bounded and never changes TwiML or SMS', async () => {
  const context = provider(async (url, init) => {
    assert.ok(String(url).endsWith(`/Calls/${callSid}.json`))
    const fields = new URLSearchParams(String(init?.body))
    assert.deepEqual([...fields], [['TimeLimit', '240']])
    return new Response(JSON.stringify({ ...call, status: 'in-progress' }))
  })
  assert.equal((await twilioLimitVoiceCall(context, { sid: callSid, from, to,
    maxDurationSeconds: 240 })).sid, callSid)
  // Calls run to their funded end, up to Twilio's own four-hour maximum.
  await assert.rejects(twilioLimitVoiceCall(context, { sid: callSid, from, to, maxDurationSeconds: 14_401 }))
  await assert.rejects(twilioLimitVoiceCall(context, { sid: callSid, from, to: '+447700900999',
    maxDurationSeconds: 240 }), (error: unknown) => error instanceof SmsProviderError && error.uncertain)
})

test('transfer redirects only the existing parent with its original duration bound', async () => {
  const context = provider(async (_url, init) => {
    const fields = new URLSearchParams(String(init?.body))
    assert.equal(fields.get('TimeLimit'), '240')
    assert.equal(fields.get('Method'), 'POST')
    assert.equal(fields.get('To'), null)
    assert.equal(fields.get('Status'), null)
    return new Response(JSON.stringify({ ...call, status: 'in-progress' }))
  })
  await twilioControlVoiceCall(context, { sid: callSid, action: 'transfer', publicOrigin: request.publicOrigin,
    transferUrl: `${request.publicOrigin}/api/voice/telephone/transfer-connect?transferId=123e4567-e89b-12d3-a456-426614174000`,
    maxDurationSeconds: 240 })
  await assert.rejects(twilioControlVoiceCall(context, { sid: callSid, action: 'transfer',
    publicOrigin: request.publicOrigin, transferUrl: request.answerUrl }))
})

test('child reconciliation stays parent scoped and refuses pagination or another account', async () => {
  let response = { calls: [{ ...call, parent_call_sid: callSid }], next_page_uri: null as string | null }
  const context = provider(async (url, init) => {
    assert.ok(String(url).endsWith(`/Calls.json?ParentCallSid=${callSid}&PageSize=20`))
    assert.equal(init?.method, 'GET')
    return new Response(JSON.stringify(response))
  })
  assert.equal((await twilioReadVoiceChildren(context, callSid)).length, 1)
  response = { ...response, next_page_uri: '/another-page' }
  await assert.rejects(twilioReadVoiceChildren(context, callSid))
  response = { calls: [{ ...call, account_sid: 'AC' + 'f'.repeat(32), parent_call_sid: callSid }], next_page_uri: null }
  await assert.rejects(twilioReadVoiceChildren(context, callSid))
})
