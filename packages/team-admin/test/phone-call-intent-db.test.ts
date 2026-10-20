import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { claimOutboundPhoneCall } from '../src/phone-call-intent.js'
import { dispatchOutboundPhoneCall } from '../src/phone-call-dispatch.js'
import { admitOutboundPhoneAnswer } from '../src/phone-call-answer.js'
import { SmsDomainError } from '../src/sms-domain.js'
import { allocateSmsNumber } from '../src/sms-number-allocation.js'
import { withSmsNumber } from './sms-domain-support.js'

if (!process.env.DATABASE_URL) throw new Error('Voice intent tests require DATABASE_URL')

test('outbound voice intent requires the current team binding and one paid reservation', async () =>
  withSmsNumber(async (f) => {
    const agent = await f.prisma.agent.create({ data: { name: 'Call agent',
      organizationId: f.organizationId, teamId: f.teams[0]!.id, visibility: 'team' } })
    try {
      await allocateSmsNumber(f.deps, f.actor, { numberId: f.number.id, revision: 0,
        teamId: f.teams[0]!.id, name: 'Calls', description: '' })
      const allocation = await f.prisma.smsAllocation.findFirstOrThrow({
        where: { numberId: f.number.id, endedAt: null },
      })
      await f.prisma.smsNumber.update({ where: { id: f.number.id }, data: { voiceCapable: true } })
      const binding = await f.prisma.phoneVoiceBinding.create({ data: { allocationId: allocation.id,
        agentId: agent.id, outboundEnabled: true, providerVerifiedAt: new Date() } })
      const key = randomUUID(), reservation = randomUUID()
      const input = { organizationId: f.organizationId, teamId: f.teams[0]!.id,
        numberId: f.number.id, idempotencyKey: key, destination: '+447700900456',
        providerAccountSid: f.number.accountSid,
        billingReservationId: reservation, modelProvider: 'gemini' as const,
        modelId: 'gemini-3.1-flash-live-preview', voiceId: 'Charon',
        authorizeTeamCall: async () => true }
      const first = await claimOutboundPhoneCall(f.prisma, input)
      assert.equal(first.agentId, agent.id)
      assert.equal(first.allocationId, allocation.id)
      assert.equal(first.billingState, 'reserved')
      assert.equal((await claimOutboundPhoneCall(f.prisma, input)).id, first.id)
      let placed = 0
      const provider = { config: f.deps.provider.config, fetchImpl: async () => {
        placed += 1
        return new Response(JSON.stringify({ sid: 'CA' + randomUUID().replaceAll('-', ''),
          account_sid: f.number.accountSid, from: first.fromNumber,
          to: first.toNumber, status: 'queued' }), { status: 201 })
      } }
      const dispatchInput = { prisma: f.prisma, provider, callId: first.id,
        publicOrigin: 'https://api.example.test' }
      const accepted = await dispatchOutboundPhoneCall(dispatchInput)
      assert.equal(accepted.state, 'accepted')
      assert.equal((await dispatchOutboundPhoneCall(dispatchInput)).state, 'already_claimed')
      assert.equal(placed, 1)
      const answerFields = { AccountSid: f.number.accountSid,
        CallSid: accepted.call!.providerCallSid!, From: first.fromNumber, To: first.toNumber }
      assert.equal(await admitOutboundPhoneAnswer(f.prisma, { callId: first.id,
        accountSid: f.number.accountSid, fields: { ...answerFields, To: '+447700900999' } }), false)
      assert.equal(await admitOutboundPhoneAnswer(f.prisma, { callId: first.id,
        accountSid: f.number.accountSid, fields: answerFields }), true)
      const uncertainIntent = await claimOutboundPhoneCall(f.prisma, { ...input,
        idempotencyKey: randomUUID(), billingReservationId: randomUUID() })
      let attempts = 0
      const uncertainInput = { ...dispatchInput, callId: uncertainIntent.id,
        provider: { config: f.deps.provider.config, fetchImpl: async () => {
          attempts += 1
          throw new Error('Response lost after dispatch')
        } } }
      assert.equal((await dispatchOutboundPhoneCall(uncertainInput)).state, 'uncertain')
      assert.equal((await dispatchOutboundPhoneCall(uncertainInput)).state, 'already_claimed')
      assert.equal(attempts, 1)
      const provenSid = 'CA' + randomUUID().replaceAll('-', '')
      assert.equal(await admitOutboundPhoneAnswer(f.prisma, { callId: uncertainIntent.id,
        accountSid: f.number.accountSid, fields: { ...answerFields, CallSid: provenSid } }), true)
      assert.equal((await f.prisma.phoneCall.findUniqueOrThrow({ where: { id: uncertainIntent.id } }))
        .dispatchState, 'accepted')
      const conflictIntent = await claimOutboundPhoneCall(f.prisma, { ...input,
        idempotencyKey: randomUUID(), billingReservationId: randomUUID() })
      const callbackSid = 'CA' + randomUUID().replaceAll('-', '')
      const replySid = 'CA' + randomUUID().replaceAll('-', '')
      const conflict = await dispatchOutboundPhoneCall({ ...dispatchInput, callId: conflictIntent.id,
        provider: { config: f.deps.provider.config, fetchImpl: async () => {
          await f.prisma.phoneCall.update({ where: { id: conflictIntent.id }, data: {
            providerCallSid: callbackSid, dispatchState: 'accepted',
          } })
          return new Response(JSON.stringify({ sid: replySid, account_sid: f.number.accountSid,
            from: conflictIntent.fromNumber, to: conflictIntent.toNumber, status: 'queued' }),
          { status: 201 })
        } } })
      assert.equal(conflict.state, 'identity_conflict')
      assert.equal(conflict.call?.providerCallSid, callbackSid)
      await assert.rejects(claimOutboundPhoneCall(f.prisma, { ...input,
        destination: '+447700900999' }), (error: unknown) =>
        error instanceof SmsDomainError && error.code === 'VOICE_CALL_KEY_REUSED')
      await assert.rejects(claimOutboundPhoneCall(f.prisma, { ...input,
        idempotencyKey: randomUUID() }), (error: unknown) => error instanceof SmsDomainError)
      await assert.rejects(claimOutboundPhoneCall(f.prisma, { ...input,
        authorizeTeamCall: async () => false }), (error: unknown) =>
        error instanceof SmsDomainError && error.code === 'VOICE_CALL_FORBIDDEN')
      await f.prisma.phoneVoiceBinding.update({ where: { id: binding.id },
        data: { outboundEnabled: false } })
      await assert.rejects(claimOutboundPhoneCall(f.prisma, { ...input,
        idempotencyKey: randomUUID(), billingReservationId: randomUUID() }),
      (error: unknown) => error instanceof SmsDomainError && error.code === 'VOICE_CALL_UNAVAILABLE')
    } finally {
      await f.prisma.phoneCall.deleteMany({ where: { organizationId: f.organizationId } })
      await f.prisma.phoneVoiceBinding.deleteMany({ where: { agentId: agent.id } })
      await f.prisma.agent.delete({ where: { id: agent.id } })
    }
  }))
