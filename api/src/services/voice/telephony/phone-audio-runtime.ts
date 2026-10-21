import WebSocket from 'ws'
import type { PrismaClient } from '@prisma/client'
import type { LedgerIdentityService } from '@nessie/runtime'
import { twilioControlVoiceCall, twilioLimitVoiceCall, type CommsSmsRuntime } from '@nessie/team-admin'
import { createLedgerTelephoneBridge } from './ledger-telephone-bridge.js'
import { phoneBillingGrant, phoneLedgerAttribution, telephoneLedgerHeaders,
  PhoneBillingOperation } from './phone-paid-admission.js'
import { recordPhoneStreamEvidence, reconcilePhoneBilling } from './phone-billing-recovery.js'
import { uoaTelephoneService } from './uoa-telephone-service.js'
import type { OpenPhoneAudioConversation } from './twilio-media-socket.js'

/** A caller-ID admission deliberately gets no private thread, memories or
 * privileged tools. Broader capabilities require a separate caller-policy port.
 */
export const openPaidPhoneAudio = (input: {
  prisma: PrismaClient; sms: CommsSmsRuntime; identity: LedgerIdentityService
}): OpenPhoneAudioConversation => async ({ call, sendAudio, clearAudio, markAudio }) => {
  const { prisma, sms, identity } = input
  if (!call.providerCallSid || call.modelProvider !== 'openai' || !call.modelId || !call.voiceId
    || call.billingState !== 'reserved') throw new Error('Telephone model admission missing')
  const { grant } = await phoneBillingGrant(prisma, call)
  const agent = await prisma.agent.findFirst({ where: { id: call.agentId!, organizationId: call.organizationId,
    deletedAt: null }, select: { name: true, systemPrompt: true, agentKind: true } })
  if (!agent) throw new Error('Telephone agent unavailable')
  const operation = await prisma.smsOperation.findUniqueOrThrow({ where: { organizationId_key: {
    organizationId: call.organizationId, key: call.id,
  } } })
  const saved = PhoneBillingOperation.parse(operation.input)
  if (saved.reservationId !== call.billingReservationId) throw new Error('Telephone reservation changed')
  await recordPhoneStreamEvidence(prisma, call.id, 'start', false)
  await twilioLimitVoiceCall(sms.provider, { sid: call.providerCallSid, from: call.fromNumber,
    to: call.toNumber, maxDurationSeconds: saved.maxDurationSeconds })
  await reconcilePhoneBilling(prisma, call.id)
  const auth = await telephoneLedgerHeaders({ identity,
    attribution: phoneLedgerAttribution(call, grant.billing_origin!) })
  const url = new URL('/v1/voice/openai/session', auth.origin); url.protocol = 'wss:'
  const socket = new WebSocket(url, { headers: auth.headers, maxPayload: 1_000_000,
    handshakeTimeout: 15_000, followRedirects: false })
  const remainingProof = call.callerProofExpiresAt
    ? Math.floor((call.callerProofExpiresAt.getTime() - Date.now()) / 1000) : saved.maxDurationSeconds
  const maxDurationSeconds = Math.min(saved.maxDurationSeconds, remainingProof)
  if (maxDurationSeconds < 1) { socket.close(); throw new Error('Telephone caller admission expired') }
  let ended = false
  let authorityTimer: ReturnType<typeof setInterval> | undefined
  const bridge = await createLedgerTelephoneBridge({ socket,
    session: { sessionId: call.id, callId: call.id, model: call.modelId, voice: call.voiceId,
      instructions: [
        `You are ${agent.name}, speaking with a person on a telephone. Introduce yourself briefly.`,
        'Speak naturally in the caller\'s language. This is a registered caller-ID session with limited assurance.',
        'You have no private conversation history, calendar, memories or action tools in this call.',
        'Do not claim to have performed an action or accessed private information. Ask the person to use Nessie for those requests.',
        // Private PA instructions may themselves disclose personal information to a guest.
        agent.agentKind === 'shared' && call.callerAccessScope === 'team_member'
          ? agent.systemPrompt ?? '' : '',
      ].join('\n'), history: [], tools: [], maxOutputTokens: 1024, maxDurationSeconds, maxResponses: 32 },
    sendAudio, clearAudio, markAudio,
    executeTool: async () => { throw new Error('Telephone tool authority unavailable') },
    onClosed: async () => {
      ended = true
      clearInterval(authorityTimer)
      const endedCall = await twilioControlVoiceCall(sms.provider, { sid: call.providerCallSid!, action: 'end',
        publicOrigin: new URL(sms.publicInboundUrl).origin }).catch(() => null)
      if (endedCall?.status === 'completed') await prisma.phoneCall.updateMany({ where: {
        id: call.id, providerCallSid: endedCall.sid, endedAt: null,
      }, data: { status: 'completed', endedAt: new Date() } })
    },
  })
  if (ended) throw new Error('Telephone session ended during admission')
  let checking = false
  authorityTimer = setInterval(() => {
    if (checking) return
    checking = true
    void (async () => {
      const current = await prisma.phoneCall.findUniqueOrThrow({ where: { id: call.id } })
      const live = await phoneBillingGrant(prisma, current)
      if (call.direction === 'inbound') {
        const admission = await uoaTelephoneService().callAdmission({ organizationId: call.organizationId,
          teamId: call.teamId, callId: call.id, number: call.fromNumber,
          ownerSubject: live.allocation.personalOwnerSub })
        if (admission.status !== 'admitted' || admission.subject !== call.callerSubject
          || admission.tokenVersion !== call.callerTokenVersion) throw new Error('Telephone caller revoked')
      }
    })().catch(async () => { await bridge.close() }).finally(() => { checking = false }).catch(() => undefined)
  }, 15_000)
  authorityTimer.unref()
  return { receive: bridge.receive, close: async signedStop => {
    clearInterval(authorityTimer)
    if (signedStop) await recordPhoneStreamEvidence(prisma, call.id, 'stop').catch(() => undefined)
    await bridge.close()
  } }
}
