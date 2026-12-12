import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import test from 'node:test'
import Fastify from 'fastify'
import type { PrismaClient } from '@prisma/client'
import { mayReadPhoneTranscript, recordPhoneAssistantText, phoneCallListWhere } from '../src/services/voice/telephony/phone-call-transcript.js'
import type { AuthorizedActionContext } from '@nessie/schemas'
import type { PhoneCall } from '@prisma/client'
import { phoneTransferRemaining, requestPhoneTransfer } from '../src/services/voice/telephony/phone-transfer.js'
import { twilioTransferVoice } from '../src/services/voice/telephony/twilio-call-wire.js'
import { recordPhoneTransferStatus } from '../src/services/voice/telephony/phone-transfer-recovery.js'
import { registerPhoneTransferWebhooks } from '../src/routes/phone-transfer-webhooks.js'
import type { RouteDeps } from '../src/routes/types.js'
import type { CommsSmsRuntime } from '../src/routes/comms/sms-runtime.js'

const id = 'ee0d6517-fd82-4630-9ecb-16f190c29399'
const accountSid = 'AC' + 'a'.repeat(32), parentSid = 'CA' + 'b'.repeat(32), childSid = 'CA' + 'c'.repeat(32)
const from = '+447700900123', to = '+447700900456'

test('telephone private history belongs to its participant, not another team manager or number owner', () => {
  const inbound = { direction: 'inbound', callerSubject: 'caller', initiatedBySubject: null }
  assert.equal(mayReadPhoneTranscript(inbound, 'caller'), true)
  assert.equal(mayReadPhoneTranscript(inbound, 'manager'), false)
  assert.equal(mayReadPhoneTranscript(inbound, null), false)
  assert.equal(mayReadPhoneTranscript({ ...inbound, direction: 'outbound', initiatedBySubject: 'owner' }, 'caller'), false)
  assert.equal(mayReadPhoneTranscript({ ...inbound, direction: 'outbound', initiatedBySubject: 'owner' }, 'owner'), true)
})

test('provider item replay preserves original text and rejects conflicting evidence', async () => {
  let transcriptItems: Array<{ id: string; itemId: string; contentIndex: number; text: string; receivedAt: string }> = []
  const tx = {
    $queryRaw: async () => [{ id }],
    phoneCall: {
      findUniqueOrThrow: async () => ({ transcriptItems }),
      update: async (args: { data: { transcriptItems: typeof transcriptItems } }) => {
        transcriptItems = args.data.transcriptItems
        return { id, transcriptItems }
      },
    },
  }
  const prisma = {
    $transaction: async <T>(fn: (client: unknown) => Promise<T>) => fn(tx),
  } as unknown as PrismaClient
  const entry = { itemId: 'item', contentIndex: 0, text: 'Ahoj, tady je odpověď.' }
  await recordPhoneAssistantText(prisma, id, entry)
  await recordPhoneAssistantText(prisma, id, entry)
  assert.equal(transcriptItems.length, 1)
  await assert.rejects(recordPhoneAssistantText(prisma, id, { ...entry, text: 'changed' }), /changed/)
  assert.equal(transcriptItems[0]?.text, entry.text)
})

test('transfer consumes remaining paid time and emits bounded unrecorded child callbacks', () => {
  assert.equal(phoneTransferRemaining(new Date(90_000), 30_000), 55)
  assert.equal(phoneTransferRemaining(new Date(90_000), 100_000), 0)
  const request = { to, callerId: from, maxDurationSeconds: 55,
    statusUrl: `https://api.example.test/api/voice/telephone/transfer-status?transferId=${id}`,
    completeUrl: `https://api.example.test/api/voice/telephone/transfer-complete?transferId=${id}` }
  const xml = twilioTransferVoice(request)
  assert.match(xml, /timeLimit="55" timeout="15" record="do-not-record"/)
  assert.match(xml, /statusCallbackEvent="initiated ringing answered completed"/)
  assert.throws(() => twilioTransferVoice({ ...request, maxDurationSeconds: 0 }))
  assert.throws(() => twilioTransferVoice({ ...request, statusUrl: 'https://other.test/arbitrary' }))
})

test('transfer progress rejects another parent and never reopens a terminal child', async () => {
  const nowIso = new Date().toISOString()
  let transfer: Record<string, unknown> = {
    id, callId: id, requestedBySubject: 'owner', fromNumber: from, toNumber: to,
    state: 'dialing', providerCallSid: null, providerStatus: null, lastProviderSequence: -1,
    reservationId: null, deadline: nowIso, maxDurationSeconds: 60, connectedAt: null, endedAt: null,
    durationSeconds: null, billingState: 'none', consumedCredits: null, fingerprint: 'fp',
    lastError: null, grantRevokedAt: null, createdAt: nowIso, updatedAt: nowIso,
  }
  const tx = { $queryRaw: async () => [], phoneCall: {
    findUnique: async () => ({ id, accountSid, providerCallSid: parentSid, transfer }),
    update: async (args: { data: { transfer?: Record<string, unknown> } }) => {
      if (args.data.transfer) transfer = args.data.transfer
      return { id, transfer }
    },
  } }
  const prisma = { $transaction: async (fn: (db: typeof tx) => unknown) => fn(tx) } as unknown as PrismaClient
  const event = { id, accountSid, parentSid, childSid, from, to, status: 'completed', sequence: 2 }
  assert.equal(await recordPhoneTransferStatus(prisma, { ...event, parentSid: childSid }), false)
  assert.equal(await recordPhoneTransferStatus(prisma, event), true)
  assert.equal(await recordPhoneTransferStatus(prisma, { ...event, status: 'ringing', sequence: 3 }), true)
  assert.equal(transfer.providerStatus, 'completed')
  assert.equal(transfer.state, 'completed')
  assert.equal(await recordPhoneTransferStatus(prisma, { ...event, childSid: parentSid, sequence: 4 }), false)
})

test('forged transfer callback never reads state; an already consumed Dial never emits another Dial', async () => {
  let reads = 0
  const app = Fastify()
  const sms = { publicInboundUrl: 'https://api.example.test/api/comms/sms/inbound', provider: {
    config: { accountSid, webhookAuthToken: 'token' },
  } } as unknown as CommsSmsRuntime
  const nowIso = new Date().toISOString()
  registerPhoneTransferWebhooks(app, { prisma: { phoneCall: { findUnique: async () => {
    reads++
    return {
      id, accountSid, providerCallSid: parentSid, fromNumber: from, toNumber: to,
      transfer: {
        id, callId: id, requestedBySubject: 'owner', fromNumber: from, toNumber: to,
        state: 'dialing', providerCallSid: null, providerStatus: null, lastProviderSequence: -1,
        reservationId: null, deadline: nowIso, maxDurationSeconds: 60, connectedAt: null, endedAt: null,
        durationSeconds: null, billingState: 'none', consumedCredits: null, fingerprint: 'fp',
        lastError: null, grantRevokedAt: null, createdAt: nowIso, updatedAt: nowIso,
      },
    }
  } } } } as unknown as RouteDeps, sms)
  const fields = { AccountSid: accountSid, CallSid: parentSid, From: from, To: to }
  const path = `/api/voice/telephone/transfer-connect?transferId=${id}`
  const signature = createHmac('sha1', 'token').update(Object.keys(fields).sort().reduce(
    (text, key) => text + key + fields[key as keyof typeof fields], `https://api.example.test${path}`)).digest('base64')
  try {
    const invalid = await app.inject({ method: 'POST', url: path,
      headers: { 'content-type': 'application/x-www-form-urlencoded', 'x-twilio-signature': 'bad' },
      payload: new URLSearchParams(fields).toString() })
    assert.equal(invalid.statusCode, 403)
    assert.equal(reads, 0)
    const retry = await app.inject({ method: 'POST', url: path,
      headers: { 'content-type': 'application/x-www-form-urlencoded', 'x-twilio-signature': signature },
      payload: new URLSearchParams(fields).toString() })
    assert.equal(retry.statusCode, 200)
    assert.equal(retry.body, '<Response><Hangup/></Response>')
  } finally { await app.close() }
})

test('an uncertain transfer retry never obtains another provider or billing dispatch', async () => {
  const nowIso = new Date().toISOString()
  const transferPayload = {
    id, callId: id, requestedBySubject: 'owner', fromNumber: from, toNumber: to,
    state: 'uncertain', providerCallSid: null, providerStatus: null, lastProviderSequence: -1,
    reservationId: null, deadline: nowIso, maxDurationSeconds: 60, connectedAt: null, endedAt: null,
    durationSeconds: null, billingState: 'none', consumedCredits: null, fingerprint: 'fp',
    lastError: null, grantRevokedAt: null, createdAt: nowIso, updatedAt: nowIso,
  }
  const prisma = { smsAllocation: { findUniqueOrThrow: async () => ({ personalOwnerSub: 'owner' }) },
    phoneCall: { findUnique: async () => ({ transfer: transferPayload }) },
  } as unknown as PrismaClient
  const actor = { actionContext: { uoaIdentity: { subject: 'owner' } } } as unknown as AuthorizedActionContext
  const input = { prisma, actor, sms: {} as CommsSmsRuntime,
    call: { id, allocationId: id } as PhoneCall, to, idempotencyKey: id }
  const result = await requestPhoneTransfer(input)
  assert.equal(result.id, id)
  assert.equal(result.state, 'uncertain')
  assert.equal(result.toNumber, to)
  await assert.rejects(requestPhoneTransfer({ ...input, to: '+447700900999' }),
    (error: unknown) => typeof error === 'object' && error !== null && 'code' in error
      && error.code === 'VOICE_TRANSFER_KEY_REUSED')
})

test('member lists are participant-scoped and manager metadata requires frozen shared-call evidence', () => {
  const scope = { organizationId: 'org', teamId: 'selected-team', subject: 'member' }
  const own = [{ direction: 'inbound', callerSubject: 'member' },
    { direction: 'outbound', initiatedBySubject: 'member' }]
  assert.deepEqual(phoneCallListWhere({ ...scope, canManageTeam: false }), {
    organizationId: 'org', teamId: 'selected-team', OR: own,
  })
  assert.deepEqual(phoneCallListWhere({ ...scope, canManageTeam: true }), {
    organizationId: 'org', teamId: 'selected-team', OR: [...own,
      { direction: 'inbound', callerAccessScope: 'team_member', allocation: { personalOwnerSub: null } }],
  })
  assert.deepEqual(phoneCallListWhere({ ...scope, subject: null, canManageTeam: false }).OR, [])
})
