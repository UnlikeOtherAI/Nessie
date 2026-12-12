import type { PhoneCall, PrismaClient } from '@prisma/client'
import { parsePhoneVoiceBinding } from '@nessie/db'

import { twilioCreateVoiceCall } from './voice-provider-calls.js'
import { smsDestinationCountry } from './sms-provider-lookup.js'
import type { SmsProviderContext } from './sms-provider-request.js'
import { personalSmsOwnerHome } from './personal-sms-scope.js'
import { domesticVoiceDialingReady } from './voice-dialing-permissions.js'
import { assertExternalPhoneDestination } from './phone-call-destination.js'
import { SmsDomainError } from './sms-domain.js'

export type PhoneCallDispatchResult = {
  state: 'accepted' | 'uncertain' | 'identity_conflict' | 'already_claimed' | 'unavailable'
  call: PhoneCall | null
}

const readCall = (prisma: PrismaClient, callId: string) =>
  prisma.phoneCall.findUnique({ where: { id: callId } })

/** One durable claimant may issue Calls.create. Any unclear result remains non-retryable. */
export const dispatchOutboundPhoneCall = async (input: {
  prisma: PrismaClient; provider: SmsProviderContext; callId: string; publicOrigin: string
  /** The duration the call's prepaid UOA reservation covers. */
  maxDurationSeconds: number
}): Promise<PhoneCallDispatchResult> => {
  const { prisma, provider, callId } = input
  const origin = new URL(input.publicOrigin)
  if (origin.protocol !== 'https:' || origin.pathname !== '/' || origin.search || origin.hash
    || origin.username || origin.password) throw new Error('Voice public origin must be HTTPS')
  const beforeClaim = await prisma.phoneCall.findFirst({ where: {
    id: callId, direction: 'outbound', accountSid: provider.config.accountSid,
    billingState: 'reserved', dispatchState: 'pending', providerCallSid: null,
  }, select: { toNumber: true, agentId: true, bindingRevision: true, organizationId: true, teamId: true,
    allocation: { select: { personalOwnerSub: true, voiceBindingAgentId: true, voiceBinding: true, number: { select: {
    country: true, voiceAllowed: true,
  } } } } } })
  if (!beforeClaim) {
    const call = await readCall(prisma, callId)
    return call?.accountSid === provider.config.accountSid && call.direction === 'outbound'
      ? { state: 'already_claimed', call } : { state: 'unavailable', call: null }
  }
  try {
    await assertExternalPhoneDestination(prisma, beforeClaim.toNumber)
  } catch (error) {
    if (!(error instanceof SmsDomainError) || error.code !== 'VOICE_AGENT_DESTINATION_BLOCKED') throw error
    return { state: 'unavailable', call: await readCall(prisma, callId) }
  }
  // The number's country is the only permitted outbound country. Perform this
  // provider-backed check before claiming the one-shot paid side effect.
  const destinationCountry = await smsDestinationCountry(provider, beforeClaim.toNumber)
  const dialingReady = destinationCountry === beforeClaim.allocation.number.country
    && await domesticVoiceDialingReady(provider, destinationCountry).catch(() => false)
  if (!beforeClaim.agentId || !beforeClaim.allocation.number.voiceAllowed
    || !dialingReady) {
    return { state: 'unavailable', call: await readCall(prisma, callId) }
  }
  const binding = parsePhoneVoiceBinding(beforeClaim.allocation.voiceBinding)
  const personal = beforeClaim.allocation.personalOwnerSub && !binding
    ? await personalSmsOwnerHome(prisma, { organizationId: beforeClaim.organizationId,
      teamId: beforeClaim.teamId, ownerSubject: beforeClaim.allocation.personalOwnerSub }) : null
  if (!binding && personal?.agentId !== beforeClaim.agentId) {
    return { state: 'unavailable', call: await readCall(prisma, callId) }
  }
  const claimed = await prisma.phoneCall.updateMany({ where: {
    id: callId, direction: 'outbound', accountSid: provider.config.accountSid,
    billingState: 'reserved', dispatchState: 'pending', providerCallSid: null,
    allocation: { endedAt: null,
      ...(personal
        ? { personalOwnerSub: beforeClaim.allocation.personalOwnerSub, voiceBindingAgentId: null }
        : {
            voiceBindingAgentId: beforeClaim.agentId,
            AND: [
              { voiceBinding: { path: ['revision'], equals: beforeClaim.bindingRevision } },
              { voiceBinding: { path: ['outboundEnabled'], equals: true } },
            ],
          }),
      number: { voiceAllowed: true, country: destinationCountry, status: { in: ['setup', 'active'] } } },
  }, data: { dispatchState: 'claimed' } })
  if (claimed.count !== 1) {
    const call = await readCall(prisma, callId)
    if (!call || call.accountSid !== provider.config.accountSid || call.direction !== 'outbound') {
      return { state: 'unavailable', call: null }
    }
    return { state: 'already_claimed', call }
  }
  const call = await readCall(prisma, callId)
  if (!call) return { state: 'unavailable', call: null }
  const answer = new URL('/api/voice/telephone/answer', origin)
  const status = new URL('/api/voice/telephone/status', origin)
  answer.searchParams.set('callId', call.id)
  status.searchParams.set('callId', call.id)
  try {
    const created = await twilioCreateVoiceCall(provider, {
      from: call.fromNumber, to: call.toNumber, publicOrigin: input.publicOrigin,
      answerUrl: answer.toString(), statusUrl: status.toString(),
      timeoutSeconds: 20, maxDurationSeconds: input.maxDurationSeconds,
    })
    // The signed progress callback can win the race with Calls.create's reply.
    // It is already authoritative when it reports this same CallSid.
    await prisma.phoneCall.updateMany({ where: { id: call.id, providerCallSid: null },
      data: { providerCallSid: created.sid, dispatchState: 'accepted' } })
    const accepted = await readCall(prisma, call.id)
    if (!accepted || accepted.providerCallSid !== created.sid) {
      return { state: 'identity_conflict', call: accepted }
    }
    if (accepted.dispatchState !== 'accepted') {
      await prisma.phoneCall.updateMany({ where: { id: call.id, providerCallSid: created.sid },
        data: { dispatchState: 'accepted' } })
    }
    return { state: 'accepted', call: await readCall(prisma, call.id) }
  } catch {
    // A network timeout can happen after Twilio accepted the call. No retry.
    // A signed callback may already have proved acceptance; do not regress it.
    await prisma.phoneCall.updateMany({ where: { id: call.id, dispatchState: 'claimed' },
      data: { dispatchState: 'uncertain' } })
    const latest = await readCall(prisma, call.id)
    return { state: latest?.dispatchState === 'accepted' ? 'accepted' : 'uncertain', call: latest }
  }
}
