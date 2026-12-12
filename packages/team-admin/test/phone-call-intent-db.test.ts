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
    let managedNumberId: string | null = null
    try {
      await allocateSmsNumber(f.deps, f.actor, { numberId: f.number.id, revision: 0,
        teamId: f.teams[0]!.id, name: 'Calls', description: '' })
      const allocation = await f.prisma.smsAllocation.findFirstOrThrow({
        where: { numberId: f.number.id, endedAt: null },
      })
      assert.equal((await f.prisma.smsNumber.findUniqueOrThrow({ where: { id: f.number.id } })).status, 'setup')
      assert.equal((await f.prisma.commsEndpoint.findUniqueOrThrow({ where: { id: allocation.endpointId } })).status,
        'read_only')
      await f.prisma.smsNumber.update({ where: { id: f.number.id },
        data: { voiceCapable: true, voiceAllowed: true } })
      const bindingPayload = { id: randomUUID(), agentId: agent.id, revision: 0, inboundEnabled: false,
        outboundEnabled: true, transferNumber: null, providerVerifiedAt: new Date().toISOString(),
        createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() }
      await f.prisma.smsAllocation.update({ where: { id: allocation.id },
        data: { voiceBindingAgentId: agent.id, voiceBinding: bindingPayload } })
      const key = randomUUID(), reservation = randomUUID()
      const input = { organizationId: f.organizationId, teamId: f.teams[0]!.id,
        numberId: f.number.id, idempotencyKey: key, destination: '+447700900456',
        providerAccountSid: f.number.accountSid,
        billingReservationId: reservation, modelProvider: 'gemini' as const,
        modelId: 'gemini-3.1-flash-live-preview', voiceId: 'Charon',
        authorizeTeamCall: async () => true }
      const lookup = async (url: string | URL | Request) => {
        const destination = decodeURIComponent(String(url).split('/').pop()!)
        return new Response(JSON.stringify({ phone_number: destination,
          country_code: destination.startsWith('+44') ? 'GB' : 'US' }))
      }
      let geoReady = true
      const dialing = () => new Response(JSON.stringify({ iso_code: 'GB',
        low_risk_numbers_enabled: geoReady,
        high_risk_special_numbers_enabled: false,
        high_risk_tollfraud_numbers_enabled: false }))
      const lookupProvider = { config: f.deps.provider.config, fetchImpl: lookup }
      const claim = (raw: typeof input) => claimOutboundPhoneCall(f.prisma, lookupProvider, raw)
      await assert.rejects(claim({ ...input, destination: f.number.number }),
        (error: unknown) => error instanceof SmsDomainError
          && error.code === 'VOICE_AGENT_DESTINATION_BLOCKED')
      const first = await claim(input)
      assert.equal(first.agentId, agent.id)
      assert.equal(first.allocationId, allocation.id)
      assert.equal(first.billingState, 'reserved')
      assert.equal((await claim(input)).id, first.id)
      let placed = 0
      const provider = { config: f.deps.provider.config, fetchImpl: async (url: string | URL | Request) => {
        if (String(url).includes('/v2/PhoneNumbers/')) return lookup(url)
        if (String(url).includes('/DialingPermissions/Countries/')) return dialing()
        placed += 1
        return new Response(JSON.stringify({ sid: 'CA' + randomUUID().replaceAll('-', ''),
          account_sid: f.number.accountSid, from: first.fromNumber,
          to: first.toNumber, status: 'queued' }), { status: 201 })
      } }
      const dispatchInput = { prisma: f.prisma, provider, callId: first.id,
        publicOrigin: 'https://api.example.test', maxDurationSeconds: 240 }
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
      const uncertainIntent = await claim({ ...input,
        idempotencyKey: randomUUID(), billingReservationId: randomUUID() })
      let attempts = 0
      const uncertainInput = { ...dispatchInput, callId: uncertainIntent.id,
        provider: { config: f.deps.provider.config, fetchImpl: async (url: string | URL | Request) => {
          if (String(url).includes('/v2/PhoneNumbers/')) return lookup(url)
          if (String(url).includes('/DialingPermissions/Countries/')) return dialing()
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
      const conflictIntent = await claim({ ...input,
        idempotencyKey: randomUUID(), billingReservationId: randomUUID() })
      const callbackSid = 'CA' + randomUUID().replaceAll('-', '')
      const replySid = 'CA' + randomUUID().replaceAll('-', '')
      const conflict = await dispatchOutboundPhoneCall({ ...dispatchInput, callId: conflictIntent.id,
        provider: { config: f.deps.provider.config, fetchImpl: async (url: string | URL | Request) => {
          if (String(url).includes('/v2/PhoneNumbers/')) return lookup(url)
          if (String(url).includes('/DialingPermissions/Countries/')) return dialing()
          await f.prisma.phoneCall.update({ where: { id: conflictIntent.id }, data: {
            providerCallSid: callbackSid, dispatchState: 'accepted',
          } })
          return new Response(JSON.stringify({ sid: replySid, account_sid: f.number.accountSid,
            from: conflictIntent.fromNumber, to: conflictIntent.toNumber, status: 'queued' }),
          { status: 201 })
        } } })
      assert.equal(conflict.state, 'identity_conflict')
      assert.equal(conflict.call?.providerCallSid, callbackSid)
      await assert.rejects(claim({ ...input,
        destination: '+447700900999' }), (error: unknown) =>
        error instanceof SmsDomainError && error.code === 'VOICE_CALL_KEY_REUSED')
      await assert.rejects(claim({ ...input,
        idempotencyKey: randomUUID() }), (error: unknown) => error instanceof SmsDomainError)
      await assert.rejects(claim({ ...input,
        authorizeTeamCall: async () => false }), (error: unknown) =>
        error instanceof SmsDomainError && error.code === 'VOICE_CALL_FORBIDDEN')
      await assert.rejects(claim({ ...input, idempotencyKey: randomUUID(),
        billingReservationId: randomUUID(), destination: '+12025550123' }),
      (error: unknown) => error instanceof SmsDomainError && error.code === 'VOICE_CALL_UNAVAILABLE')
      const domesticIntent = await claim({ ...input, idempotencyKey: randomUUID(),
        billingReservationId: randomUUID() })
      const beforeDomesticCheck = placed
      await f.prisma.phoneCall.update({ where: { id: domesticIntent.id },
        data: { toNumber: '+12025550123' } })
      assert.equal((await dispatchOutboundPhoneCall({ ...dispatchInput,
        callId: domesticIntent.id })).state, 'unavailable')
      assert.equal(placed, beforeDomesticCheck)
      assert.equal((await f.prisma.phoneCall.findUniqueOrThrow({ where: { id: domesticIntent.id } }))
        .dispatchState, 'pending')
      const blockedGeoIntent = await claim({ ...input, idempotencyKey: randomUUID(),
        billingReservationId: randomUUID() })
      geoReady = false
      assert.equal((await dispatchOutboundPhoneCall({ ...dispatchInput,
        callId: blockedGeoIntent.id })).state, 'unavailable')
      assert.equal(placed, beforeDomesticCheck)
      geoReady = true
      const laterIntent = await claim({ ...input, idempotencyKey: randomUUID(),
        billingReservationId: randomUUID(), destination: '+447700900777' })
      const managed = await f.prisma.smsNumber.create({ data: {
        organizationId: f.organizationId, businessId: f.number.businessId,
        applicationId: f.number.applicationId, accountSid: f.number.accountSid,
        providerSid: `PN${randomUUID().replaceAll('-', '')}`, number: laterIntent.toNumber,
        country: 'GB', name: 'Another team line', status: 'active',
      } })
      managedNumberId = managed.id
      assert.equal((await dispatchOutboundPhoneCall({ ...dispatchInput,
        callId: laterIntent.id })).state, 'unavailable')
      assert.equal(placed, beforeDomesticCheck)
      assert.equal((await f.prisma.phoneCall.findUniqueOrThrow({ where: { id: laterIntent.id } }))
        .dispatchState, 'pending')
      await f.prisma.smsNumber.update({ where: { id: managed.id }, data: { status: 'released' } })
      await claim({ ...input, idempotencyKey: randomUUID(),
        billingReservationId: randomUUID(), destination: laterIntent.toNumber })
      await f.prisma.smsNumber.update({ where: { id: f.number.id }, data: { voiceAllowed: false } })
      await assert.rejects(claim({ ...input, idempotencyKey: randomUUID(),
        billingReservationId: randomUUID() }),
      (error: unknown) => error instanceof SmsDomainError && error.code === 'VOICE_CALL_UNAVAILABLE')
      await f.prisma.smsNumber.update({ where: { id: f.number.id }, data: { voiceAllowed: true } })
      await f.prisma.smsAllocation.update({ where: { id: allocation.id },
        data: { voiceBinding: { ...bindingPayload, outboundEnabled: false } } })
      await assert.rejects(claim({ ...input,
        idempotencyKey: randomUUID(), billingReservationId: randomUUID() }),
      (error: unknown) => error instanceof SmsDomainError && error.code === 'VOICE_CALL_UNAVAILABLE')
    } finally {
      await f.prisma.phoneCall.deleteMany({ where: { organizationId: f.organizationId } })
      if (managedNumberId) await f.prisma.smsNumber.delete({ where: { id: managedNumberId } })
      await f.prisma.smsAllocation.updateMany({ where: { voiceBindingAgentId: agent.id },
        data: { voiceBindingAgentId: null, voiceBinding: undefined } })
      await f.prisma.agent.delete({ where: { id: agent.id } })
    }
  }))
