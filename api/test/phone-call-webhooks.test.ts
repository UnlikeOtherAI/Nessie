import assert from 'node:assert/strict'
import { createHmac, randomUUID } from 'node:crypto'
import test from 'node:test'

import Fastify from 'fastify'

import { registerPhoneCallWebhookRoutes } from '../src/routes/phone-call-webhooks.js'
import type { CommsSmsRuntime } from '../src/routes/comms/sms-runtime.js'
import type { RouteDeps } from '../src/routes/types.js'

const callId = randomUUID()
const accountSid = 'AC' + 'a'.repeat(32)
const callSid = 'CA' + 'b'.repeat(32)
const endpoint = `https://api.example.test/api/voice/telephone/answer?callId=${callId}`
const fields = { AccountSid: accountSid, CallSid: callSid,
  From: '+447700900123', To: '+447700900456' }

const signature = (url: string, form: Record<string, string>): string =>
  createHmac('sha1', 'test-voice-webhook-token').update(Object.keys(form).sort().reduce(
    (material, key) => material + key + form[key], url)).digest('base64')

test('telephone answer validates the exact Twilio signature and never opens media before admission', async () => {
  let writes = 0
  const call = { id: callId, accountSid, direction: 'outbound',
    fromNumber: fields.From, toNumber: fields.To, billingState: 'reserved',
    dispatchState: 'claimed', endedAt: null, providerCallSid: null }
  const prisma = { $transaction: async (run: (tx: unknown) => Promise<unknown>) => run({
    $queryRaw: async () => [{ id: callId }],
    phoneCall: { findUnique: async () => call, update: async () => { writes += 1; return call } },
  }) }
  const sms = { publicInboundUrl: 'https://api.example.test/api/comms/webhooks/sms/inbound',
    provider: { config: { accountSid, webhookAuthToken: 'test-voice-webhook-token' } } }
  const app = Fastify()
  registerPhoneCallWebhookRoutes(app, { prisma } as unknown as RouteDeps,
    sms as unknown as CommsSmsRuntime)
  try {
    const body = new URLSearchParams(fields).toString()
    const invalid = await app.inject({ method: 'POST',
      url: `/api/voice/telephone/answer?callId=${callId}`,
      headers: { 'content-type': 'application/x-www-form-urlencoded',
        'x-twilio-signature': signature(endpoint + '&changed=1', fields) }, payload: body })
    assert.equal(invalid.statusCode, 403)
    assert.equal(writes, 0)
    const valid = await app.inject({ method: 'POST',
      url: `/api/voice/telephone/answer?callId=${callId}`,
      headers: { 'content-type': 'application/x-www-form-urlencoded',
        'x-twilio-signature': signature(endpoint, fields) }, payload: body })
    assert.equal(valid.statusCode, 200)
    assert.equal(writes, 1)
    assert.match(valid.body, /cannot take your call right now/)
    assert.doesNotMatch(valid.body, /<Connect>/)
    const wrongLeg = { ...fields, To: '+447700900999', CallStatus: 'ringing',
      SequenceNumber: '0' }
    const statusUrl = `https://api.example.test/api/voice/telephone/status?callId=${callId}`
    const mismatched = await app.inject({ method: 'POST',
      url: `/api/voice/telephone/status?callId=${callId}`,
      headers: { 'content-type': 'application/x-www-form-urlencoded',
        'x-twilio-signature': signature(statusUrl, wrongLeg) },
      payload: new URLSearchParams(wrongLeg).toString() })
    assert.equal(mismatched.statusCode, 404)
    assert.equal(writes, 1)
  } finally {
    await app.close()
  }
})

test('signed inbound call with a pending member number gets verification guidance and hangs up', async () => {
  let created = 0
  let lookups = 0
  const incoming = { AccountSid: accountSid, CallSid: callSid,
    From: fields.From, To: fields.To }
  const allocationId = randomUUID()
  const organizationId = randomUUID()
  const teamId = randomUUID()
  const numberId = randomUUID()
  const prisma = { smsNumber: { findFirst: async () => ({ id: numberId }) },
    $transaction: async (run: (tx: unknown) => Promise<unknown>) => run({
      $executeRaw: async () => undefined,
      smsNumber: { findFirst: async () => ({ organizationId, allocations: [{
        id: allocationId, endpoint: { teamId, status: 'active' }, voiceBinding: null,
      }] }) },
      phoneCall: { findUnique: async () => null, create: async ({ data }: { data: Record<string, unknown> }) => {
        created += 1
        return { id: randomUUID(), ...data }
      } },
    }) }
  const sms = { publicInboundUrl: 'https://api.example.test/api/comms/webhooks/sms/inbound',
    provider: { config: { accountSid, webhookAuthToken: 'test-voice-webhook-token' } } }
  const app = Fastify()
  registerPhoneCallWebhookRoutes(app, { prisma } as unknown as RouteDeps,
    sms as unknown as CommsSmsRuntime, { lookup: async (call) => {
      lookups += 1
      assert.equal(call.organizationId, organizationId)
      assert.equal(call.teamId, teamId)
      assert.equal(call.number, incoming.From)
      return { match: { state: 'pending' }, authentication: 'none' }
    } })
  try {
    const body = new URLSearchParams(incoming).toString()
    const invalid = await app.inject({ method: 'POST', url: '/api/voice/telephone/incoming',
      headers: { 'content-type': 'application/x-www-form-urlencoded',
        'x-twilio-signature': signature('https://api.example.test/api/voice/telephone/answer', incoming) },
      payload: body })
    assert.equal(invalid.statusCode, 403)
    assert.equal(created, 0)
    const valid = await app.inject({ method: 'POST', url: '/api/voice/telephone/incoming',
      headers: { 'content-type': 'application/x-www-form-urlencoded',
        'x-twilio-signature': signature('https://api.example.test/api/voice/telephone/incoming', incoming) },
      payload: body })
    assert.equal(valid.statusCode, 200)
    assert.equal(created, 1)
    assert.equal(lookups, 1)
    assert.match(valid.body, /number is not verified/)
    assert.match(valid.body, /Verify my number/)
    assert.match(valid.body, /<Hangup\/>/)
    assert.doesNotMatch(valid.body, /<Connect>/)
  } finally { await app.close() }
})

test('signed inbound call from an unknown number keeps external Clients authority', async () => {
  const organizationId = randomUUID(), teamId = randomUUID(), allocationId = randomUUID()
  const incoming = { AccountSid: accountSid, CallSid: callSid,
    From: fields.From, To: fields.To }
  const responderId = randomUUID()
  let savedCall: Record<string, unknown> | null = null
  const prisma = { smsNumber: { findFirst: async () => ({ id: randomUUID() }) },
    smsAllocation: { findFirst: async () => ({ endpointId: randomUUID() }) },
    commsEndpointAgentAccess: { findFirst: async ({ where }: { where: { mode: string } }) => {
      assert.equal(where.mode, 'auto')
      return { agentId: responderId }
    } },
    phoneCall: { updateMany: async ({ data }: { data: Record<string, unknown> }) => {
      savedCall = { ...savedCall, ...data }
      return { count: 1 }
    }, findUnique: async () => savedCall },
    $transaction: async (run: (tx: unknown) => Promise<unknown>) => run({
      $executeRaw: async () => undefined,
      smsNumber: { findFirst: async () => ({ organizationId, allocations: [{
        id: allocationId, endpoint: { teamId, status: 'active' }, voiceBinding: null,
      }] }) },
      phoneCall: { findUnique: async () => null,
        create: async ({ data }: { data: Record<string, unknown> }) => {
          savedCall = { id: callId, ...data, agentId: null,
            proofState: 'unstarted', callerSubject: null, endedAt: null }
          return savedCall
        } },
    }) }
  const sms = { publicInboundUrl: 'https://api.example.test/api/comms/webhooks/sms/inbound',
    provider: { config: { accountSid, webhookAuthToken: 'test-voice-webhook-token' } } }
  const app = Fastify()
  registerPhoneCallWebhookRoutes(app, { prisma } as unknown as RouteDeps,
    sms as unknown as CommsSmsRuntime, {
      lookup: async () => ({ authentication: 'none', match: null }),
    })
  try {
    const response = await app.inject({ method: 'POST', url: '/api/voice/telephone/incoming',
      headers: { 'content-type': 'application/x-www-form-urlencoded',
        'x-twilio-signature': signature('https://api.example.test/api/voice/telephone/incoming', incoming) },
      payload: new URLSearchParams(incoming).toString() })
    assert.equal(response.statusCode, 200)
    assert.equal(savedCall?.['proofState'], 'external')
    assert.equal(savedCall?.['agentId'], responderId)
    assert.equal(savedCall?.['callerSubject'], null)
    assert.match(response.body, /cannot take your call right now/)
    assert.doesNotMatch(response.body, /<Connect>/)
  } finally { await app.close() }
})

test('a saved verified caller is admitted without another six-digit prompt', async () => {
  const organizationId = randomUUID(), teamId = randomUUID(), allocationId = randomUUID()
  const incoming = { AccountSid: accountSid, CallSid: callSid,
    From: fields.From, To: fields.To }
  let admitted = 0
  let state = 'unstarted'
  let selectedAgent: string | null = null
  const assistantId = randomUUID()
  let savedCall: Record<string, unknown> | null = null
  const prisma = { smsNumber: { findFirst: async () => ({ id: randomUUID() }) },
    user: { findUnique: async () => ({ id: randomUUID(),
      organizationMembers: [{ id: randomUUID() }] }) },
    channel: { findUnique: async () => ({ id: randomUUID(), organizationId, deletedAt: null,
      type: 'dm', systemChannelType: 'personal_assistant', members: [{ id: randomUUID() }],
      agentBindings: [{ agent: { id: assistantId, organizationId, deletedAt: null,
        agentKind: 'personal_assistant', systemManaged: true } }] }) },
    thread: { findFirst: async () => ({ id: randomUUID() }) },
    phoneCall: { findUnique: async () => savedCall,
      updateMany: async ({ data }: { data: { proofState?: string; agentId?: string } }) => {
      if (data.proofState) state = data.proofState
      if (data.agentId) selectedAgent = data.agentId
      savedCall = { ...savedCall, ...data }
      return { count: 1 }
    } },
    $transaction: async (run: (tx: unknown) => Promise<unknown>) => run({
      $executeRaw: async () => undefined,
      smsNumber: { findFirst: async () => ({ organizationId, allocations: [{
        id: allocationId, endpoint: { teamId, status: 'active' }, voiceBinding: null,
      }] }) },
      phoneCall: { findUnique: async () => null,
        create: async ({ data }: { data: Record<string, unknown> }) => {
          savedCall = { id: callId, ...data, agentId: null,
            proofState: 'unstarted', callerSubject: null,
            callerTokenVersion: null, endedAt: null }
          return savedCall
        } },
    }) }
  const sms = { publicInboundUrl: 'https://api.example.test/api/comms/webhooks/sms/inbound',
    provider: { config: { accountSid, webhookAuthToken: 'test-voice-webhook-token' } } }
  const app = Fastify()
  registerPhoneCallWebhookRoutes(app, { prisma } as unknown as RouteDeps,
    sms as unknown as CommsSmsRuntime, {
      lookup: async () => ({ authentication: 'none', match: {
        state: 'verified', subject: 'member-1', verifiedAt: new Date().toISOString(),
      } }),
      callAdmission: async (call) => {
        admitted += 1
        return { status: 'admitted', authentication: 'registered_caller_id',
          assurance: 'registered_caller_id', possession_verified_this_call: false,
          subject: 'member-1', tokenVersion: 2, organisationId: call.organizationId,
          teamId: call.teamId, callId: call.callId, issuedAt: new Date().toISOString(),
          expiresAt: new Date(Date.now() + 300_000).toISOString() }
      },
    })
  try {
    const valid = await app.inject({ method: 'POST', url: '/api/voice/telephone/incoming',
      headers: { 'content-type': 'application/x-www-form-urlencoded',
        'x-twilio-signature': signature('https://api.example.test/api/voice/telephone/incoming', incoming) },
      payload: new URLSearchParams(incoming).toString() })
    assert.equal(valid.statusCode, 200)
    assert.equal(admitted, 1)
    assert.equal(state, 'registered_caller_id')
    assert.equal(selectedAgent, assistantId)
    assert.doesNotMatch(valid.body, /<Gather|six.digit|number is not verified/)
    assert.match(valid.body, /cannot take your call right now/)
  } finally { await app.close() }
})

test('signed call proof binds six DTMF digits to the original call and consumes them once', async () => {
  const challengeId = randomUUID()
  let proofState = 'sent'
  let verified = 0
  const call = { id: callId, organizationId: randomUUID(), teamId: randomUUID(),
    direction: 'inbound', accountSid, providerCallSid: callSid,
    fromNumber: fields.From, toNumber: fields.To, endedAt: null,
    get proofState() { return proofState }, proofChallengeId: challengeId }
  const prisma = { phoneCall: {
    findUnique: async () => call,
    updateMany: async ({ data }: { data: { proofState: string } }) => {
      proofState = data.proofState
      return { count: 1 }
    },
  } }
  const sms = { publicInboundUrl: 'https://api.example.test/api/comms/webhooks/sms/inbound',
    provider: { config: { accountSid, webhookAuthToken: 'test-voice-webhook-token' } } }
  const app = Fastify()
  registerPhoneCallWebhookRoutes(app, { prisma } as unknown as RouteDeps,
    sms as unknown as CommsSmsRuntime, {
      lookup: async () => ({ match: null, authentication: 'none' }),
      verifyProof: async (input) => {
        verified += 1
        assert.equal(input.callId, callId)
        assert.equal(input.challengeId, challengeId)
        assert.equal(input.number, fields.From)
        return { status: 'verified', authentication: 'telephone_sms',
          subject: 'uoa-member', tokenVersion: 3, organisationId: call.organizationId,
          teamId: call.teamId, callId, verifiedAt: new Date().toISOString(),
          expiresAt: new Date(Date.now() + 5 * 60_000).toISOString() }
      },
    })
  try {
    const url = `https://api.example.test/api/voice/telephone/proof?callId=${callId}&challengeId=${challengeId}`
    const proofFields = { ...fields, Digits: '123456' }
    const invalid = await app.inject({ method: 'POST', url: new URL(url).pathname + new URL(url).search,
      headers: { 'content-type': 'application/x-www-form-urlencoded',
        'x-twilio-signature': signature(url + '&tampered=1', proofFields) },
      payload: new URLSearchParams(proofFields).toString() })
    assert.equal(invalid.statusCode, 403)
    assert.equal(verified, 0)
    const valid = await app.inject({ method: 'POST', url: new URL(url).pathname + new URL(url).search,
      headers: { 'content-type': 'application/x-www-form-urlencoded',
        'x-twilio-signature': signature(url, proofFields) },
      payload: new URLSearchParams(proofFields).toString() })
    assert.equal(valid.statusCode, 200)
    assert.equal(proofState, 'verified')
    assert.equal(verified, 1)
    assert.doesNotMatch(valid.body, /<Connect>/)
    const replay = await app.inject({ method: 'POST', url: new URL(url).pathname + new URL(url).search,
      headers: { 'content-type': 'application/x-www-form-urlencoded',
        'x-twilio-signature': signature(url, proofFields) },
      payload: new URLSearchParams(proofFields).toString() })
    assert.equal(replay.statusCode, 200)
    assert.equal(verified, 1)
  } finally { await app.close() }
})
