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
