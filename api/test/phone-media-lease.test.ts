import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import type { PhoneCall, PrismaClient } from '@prisma/client'

import { claimPhoneMediaLease, preparePhoneMediaLease } from '../src/services/voice/telephony/phone-media-lease.js'

const accountSid = `AC${'a'.repeat(32)}`
const callSid = `CA${'b'.repeat(32)}`
const streamSid = `MZ${'c'.repeat(32)}`
const now = new Date('2026-10-21T12:00:00.000Z')

const fixture = (overrides: Partial<PhoneCall> = {}) => {
  let row = { id: randomUUID(), accountSid, providerCallSid: callSid,
    agentId: randomUUID(), modelProvider: 'openai', modelId: 'gpt-realtime-2.1',
    billingState: 'reserved', endedAt: null, direction: 'outbound',
    callerSubject: null, callerAccessScope: null, proofState: 'unstarted', callerProofExpiresAt: null,
    streamNonceHash: null, streamExpiresAt: null, streamClaimedAt: null,
    streamSid: null, createdAt: now, ...overrides } as PhoneCall
  let writes = 0
  const tx = { $queryRaw: async () => [{ id: row.id }],
    phoneCall: { findUnique: async () => row, update: async ({ data }: {
      data: Partial<PhoneCall> }) => { writes += 1; row = { ...row, ...data }; return row },
    } }
  const prisma = { $transaction: async (work: (client: typeof tx) => Promise<unknown>) => work(tx) }
  return { prisma: prisma as unknown as PrismaClient, row: () => row, writes: () => writes }
}

test('one paid answer keeps its nonce across retries and the first stream claim wins', async () => {
  const call = fixture()
  const input = { callId: call.row().id, accountSid, callSid, authToken: 'secret', now }
  const first = await preparePhoneMediaLease(call.prisma, input)
  assert.match(first ?? '', /^[A-Za-z0-9_-]{32,128}$/)
  assert.equal(await preparePhoneMediaLease(call.prisma, input), first)
  assert.equal(call.writes(), 1)
  const claim = { callId: input.callId, accountSid, callSid, streamSid, nonce: first ?? '',
    now: new Date(now.getTime() + 1000) }
  assert.equal(await claimPhoneMediaLease(call.prisma, { ...claim, nonce: 'x'.repeat(43) }), null)
  assert.equal((await claimPhoneMediaLease(call.prisma, claim))?.streamSid, streamSid)
  assert.equal(await claimPhoneMediaLease(call.prisma, claim), null)
  assert.equal(await preparePhoneMediaLease(call.prisma, input), null)
  assert.equal(call.writes(), 2)
})

test('expired, unauthorised, and unproved member calls never open a media session', async () => {
  const unpaid = fixture({ billingState: 'unreserved' })
  const request = { callId: unpaid.row().id, accountSid, callSid, authToken: 'secret', now }
  assert.equal(await preparePhoneMediaLease(unpaid.prisma, request), null)
  const member = fixture({ direction: 'inbound', callerSubject: 'uoa-subject',
    proofState: 'sent', callerProofExpiresAt: new Date(now.getTime() + 5000) })
  const memberRequest = { ...request, callId: member.row().id }
  assert.equal(await preparePhoneMediaLease(member.prisma, memberRequest), null)
  const proved = fixture({ direction: 'inbound', callerSubject: 'uoa-subject',
    callerAccessScope: 'team_member', proofState: 'verified',
    callerProofExpiresAt: new Date(now.getTime() + 5000) })
  const provedRequest = { ...request, callId: proved.row().id }
  const nonce = await preparePhoneMediaLease(proved.prisma, provedRequest)
  assert.ok(nonce)
  assert.equal(await claimPhoneMediaLease(proved.prisma, { callId: proved.row().id,
    accountSid, callSid, streamSid, nonce,
    now: new Date(now.getTime() + 5000) }), null)
  const valid = fixture()
  const lateNonce = await preparePhoneMediaLease(valid.prisma, { ...request,
    callId: valid.row().id })
  assert.ok(lateNonce)
  assert.equal(await claimPhoneMediaLease(valid.prisma, { callId: valid.row().id,
    accountSid, callSid, streamSid, nonce: lateNonce,
    now: new Date(now.getTime() + 90_000) }), null)
})
