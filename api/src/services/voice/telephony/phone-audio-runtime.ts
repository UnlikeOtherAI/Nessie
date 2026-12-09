import { readTelephoneAgentCore } from './telephone-agent-core.js'
import type { TelephoneAdmission } from './uoa-telephone-service.js'
import { voiceAgentCore } from '../voice-agent-core.js'
import { personalGuestTelephoneInstructions } from './telephone-guest-calendar.js'
import WebSocket from 'ws'
import { recordPhoneAssistantText } from './phone-call-transcript.js'
import type { PrismaClient } from '@prisma/client'
import type { FileService, LedgerIdentityService } from '@nessie/runtime'
import { twilioControlVoiceCall, twilioLimitVoiceCall, type CommsSmsRuntime } from '@nessie/team-admin'
import { createLedgerTelephoneBridge } from './ledger-telephone-bridge.js'
import { LEDGER_SESSION_MAX_RESPONSES, LEDGER_SESSION_MAX_SECONDS } from './ledger-telephone-session.js'
import { phoneBillingGrant, phoneLedgerAttribution, telephoneLedgerHeaders,
  PhoneBillingOperation } from './phone-paid-admission.js'
import { recordPhoneCallEnding, recordPhoneStreamEvidence, reconcilePhoneBilling } from './phone-billing-recovery.js'
import { uoaTelephoneService } from './uoa-telephone-service.js'
import { buildVoiceSystemInstruction } from '../voice-context.js'
import { loadTelephoneCallerContext } from './telephone-caller-context.js'
import { executeTelephoneTool, telephoneToolDeclarations } from './telephone-caller-tools.js'
import type { OpenPhoneAudioConversation } from './twilio-media-socket.js'

/** The admitted member may read their own agent conversation. Public tools
 * remain available to verified guests; no telephone caller receives a browser session.
 */
export const openPaidPhoneAudio = (input: {
  files: FileService; prisma: PrismaClient; sms: CommsSmsRuntime; identity: LedgerIdentityService
}): OpenPhoneAudioConversation => async ({ call, sendAudio, clearAudio, markAudio }) => {
  const { prisma, sms, identity } = input
  if (!call.providerCallSid || call.modelProvider !== 'openai' || !call.modelId || !call.voiceId
    || call.billingState !== 'reserved') throw new Error('Telephone model admission missing')
  const { grant, allocation } = await phoneBillingGrant(prisma, call)
  const agent = await prisma.agent.findFirst({ where: { id: call.agentId!, organizationId: call.organizationId,
    deletedAt: null }, select: { id: true, name: true, systemPrompt: true, agentKind: true,
      visibility: true, systemManaged: true, speakingStyle: true } })
  if (!agent) throw new Error('Telephone agent unavailable')
  let memberAdmission: Extract<TelephoneAdmission, { status: 'admitted' }> | undefined
  if (call.direction === 'inbound') {
    const admission = await uoaTelephoneService().callAdmission({ organizationId: call.organizationId,
      teamId: call.teamId, callId: call.id, number: call.fromNumber,
      ownerSubject: allocation.personalOwnerSub })
    if (admission.status !== 'admitted' || admission.subject !== call.callerSubject
      || admission.tokenVersion !== call.callerTokenVersion) throw new Error('Telephone caller revoked')
    memberAdmission = admission
  }
  const context = await loadTelephoneCallerContext(prisma, call)
  const viewer = context.viewerUserId
  const memberCore = viewer && memberAdmission
    ? await voiceAgentCore(agent, () => readTelephoneAgentCore(prisma, input.files, memberAdmission!, viewer, agent.id))
    : null
  const tools = telephoneToolDeclarations(context, call)
  const operation = await prisma.smsOperation.findUniqueOrThrow({ where: { organizationId_key: {
    organizationId: call.organizationId, key: call.id,
  } } })
  const saved = PhoneBillingOperation.parse(operation.input)
  if (saved.reservationId !== call.billingReservationId) throw new Error('Telephone reservation changed')
  await recordPhoneStreamEvidence(prisma, call.id, 'start', false)
  await twilioLimitVoiceCall(sms.provider, { sid: call.providerCallSid, from: call.fromNumber,
    to: call.toNumber, maxDurationSeconds: saved.maxDurationSeconds })
  await reconcilePhoneBilling(prisma, call.id)
  // Twilio counts the prepaid time from the answer, which can precede the stream.
  const started = await prisma.phoneCall.findUniqueOrThrow({ where: { id: call.id } })
  const answeredAt = Math.min(started.answeredAt?.getTime() ?? Date.now(),
    started.streamClaimedAt?.getTime() ?? Date.now())
  // Each Ledger session of this call is separately signed and admitted.
  const openSocket = async () => {
    const auth = await telephoneLedgerHeaders({ identity,
      attribution: phoneLedgerAttribution(call, grant.billing_origin!) })
    const url = new URL('/v1/voice/openai/session', auth.origin); url.protocol = 'wss:'
    return new WebSocket(url, { headers: auth.headers, maxPayload: 1_000_000,
      handshakeTimeout: 15_000, followRedirects: false })
  }
  // The caller's authority is rechecked with UOA every 15 seconds below, so the
  // first admission's expiry is no deadline for the call; only its funding is.
  const ending = { at: answeredAt + saved.maxDurationSeconds * 1000,
    reason: saved.creditLimited ? 'credits_exhausted' as const : 'time_limit' as const }
  let ended = false
  let authorityTimer: ReturnType<typeof setInterval> | undefined
  const bridge = await createLedgerTelephoneBridge({ openSocket,
    session: { sessionId: call.id, callId: call.id, model: call.modelId, voice: call.voiceId,
      instructions: memberCore
        ? buildVoiceSystemInstruction({ agentName: agent.name, ...memberCore,
          agentKind: agent.agentKind, agentVisibility: agent.visibility,
          agentSystemManaged: agent.systemManaged,
          toolNames: tools.map(tool => tool.name),
          conversationType: 'dm', conversationVisibility: 'private' })
        : [
          `You are ${agent.name}, speaking with a person on a telephone. Introduce yourself briefly.`,
          'Speak naturally in the caller\'s language.',
          call.direction === 'inbound' && call.callerAccessScope === 'personal_guest'
            ? personalGuestTelephoneInstructions
            : 'This call has public web search. You have no private history, calendar or action authority.',
          'Do not claim to have performed an action or accessed private information.',
        ].join('\n'), history: context.history, tools,
      maxOutputTokens: 1024, maxDurationSeconds: LEDGER_SESSION_MAX_SECONDS,
      maxResponses: LEDGER_SESSION_MAX_RESPONSES },
    ending, sendAudio, clearAudio, markAudio,
    executeTool: (name, args, providerCallId) => executeTelephoneTool({ prisma, identity, call,
      context, name, args, toolCallId: providerCallId }),
    onAssistantText: text => recordPhoneAssistantText(prisma, call.id, text),
    onClosed: async (_receipt, endedFor) => {
      ended = true
      clearInterval(authorityTimer)
      if (endedFor) await recordPhoneCallEnding(prisma, call.id, endedFor).catch(() => undefined)
      const transfer = await prisma.phoneCallTransfer.findUnique({ where: { callId: call.id } })
      // A claimed redirect owns this parent leg; closing model audio must not hang up its human leg.
      if (transfer && ['redirecting', 'dialing', 'uncertain', 'completed'].includes(transfer.state)) return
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
