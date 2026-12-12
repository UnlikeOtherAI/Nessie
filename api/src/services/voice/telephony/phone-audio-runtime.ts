import { verifySessionOccurrence } from '../../interactive-session-occurrence.js'
import { readTelephoneAgentCore } from './telephone-agent-core.js'
import { voiceAgentCore } from '../voice-agent-core.js'
import { personalGuestTelephoneInstructions } from './telephone-guest-calendar.js'
import WebSocket from 'ws'
import { recordPhoneAssistantText } from './phone-call-transcript.js'
import type { PrismaClient } from '@prisma/client'
import type { FileService, LedgerIdentityService, UoaAssuranceResolver } from '@nessie/runtime'
import { resolveSelectedTeamManagement, twilioControlVoiceCall, twilioLimitVoiceCall, type CommsSmsRuntime } from '@nessie/team-admin'
import { createLedgerTelephoneBridge } from './ledger-telephone-bridge.js'
import { LEDGER_SESSION_MAX_RESPONSES, LEDGER_SESSION_MAX_SECONDS } from './ledger-telephone-session.js'
import { phoneBillingGrant, phoneLedgerAttribution, telephoneLedgerHeaders,
  PhoneBillingOperation } from './phone-paid-admission.js'
import { phoneCallFingerprint } from './phone-call-funding.js'
import { recordPhoneCallEnding, recordPhoneStreamEvidence, reconcilePhoneBilling } from './phone-billing-recovery.js'
import { parsePhoneCallTransfer } from './phone-transfer.js'
import { uoaTelephoneService } from './uoa-telephone-service.js'
import { buildVoiceSystemInstruction } from '../voice-context.js'
import { loadTelephoneCallerContext, resolveTelephoneCallerScope } from './telephone-caller-context.js'
import { executeTelephoneTool, telephoneToolDeclarations } from './telephone-caller-tools.js'
import type { OpenPhoneAudioConversation } from './twilio-media-socket.js'

/** The admitted member may read their own agent conversation. Public tools
 * remain available to verified guests; no telephone caller receives a browser session.
 */
export const openPaidPhoneAudio = (input: {
  assuranceResolver: UoaAssuranceResolver
  files: FileService
  prisma: PrismaClient
  sms: CommsSmsRuntime
  identity: LedgerIdentityService
}): OpenPhoneAudioConversation => async ({ call, sendAudio, clearAudio, markAudio }) => {
  const { prisma, sms, identity } = input
  if (!call.providerCallSid || call.modelProvider !== 'openai' || !call.modelId || !call.voiceId
    || call.billingState !== 'reserved') throw new Error('Telephone model admission missing')
  const { grant, authorizerId } = await phoneBillingGrant(prisma, call)
  const operation = await prisma.smsOperation.findUniqueOrThrow({ where: { organizationId_key: {
    organizationId: call.organizationId, key: call.id,
  } } })
  const saved = PhoneBillingOperation.parse(operation.input)
  const model = { provider: call.modelProvider, model: call.modelId, voice: call.voiceId } as const
  if (operation.kind !== 'voice_call' || saved.callId !== call.id || !saved.reservationId
    || saved.reservationId !== call.billingReservationId || saved.grantId !== grant.id || !authorizerId
    || saved.fingerprint !== phoneCallFingerprint(call, grant.id, model, saved.maxDurationSeconds)) {
    throw new Error('Telephone reservation changed')
  }
  const checkOccurrence = async (create = false) => {
    const current = await prisma.phoneCall.findUniqueOrThrow({ where: { id: call.id } })
    const live = await phoneBillingGrant(prisma, current)
    const boundFields = ['agentId', 'organizationId', 'teamId', 'allocationId', 'bindingRevision', 'direction',
      'fromNumber', 'toNumber', 'callerSubject', 'callerTokenVersion', 'streamSid', 'callerAccessScope',
      'initiatedBySubject', 'providerCallSid', 'modelProvider', 'modelId', 'voiceId',
      'billingReservationId', 'billingState'] as const
    if (boundFields.some(field => current[field] !== call[field])
      || live.grant.id !== saved.grantId || live.authorizerId !== authorizerId
      || !current.agentId || !live.grant.billing_origin) throw new Error('Telephone scope changed')
    const origin = live.grant.billing_origin
    const sponsor = live.sponsor
    if (!sponsor || sponsor.actor.actorType !== 'user' || sponsor.actor.actorId !== authorizerId
      || sponsor.tenant.organizationId !== current.organizationId || sponsor.tenant.teamId !== current.teamId
      || sponsor.actionContext.uoaIdentity?.subject !== origin.subject) throw new Error('Telephone grant needs confirmation')
    const access = await resolveSelectedTeamManagement(prisma, sponsor, { assuranceResolver: input.assuranceResolver })
    if (!access.canManageTeam || !access.isTeamMember || access.teamId !== current.teamId) {
      throw new Error('Telephone grant authorizer no longer has access')
    }
    let verifiedCaller
    if (current.direction === 'inbound') {
      const admission = await uoaTelephoneService().callAdmission({ organizationId: current.organizationId,
        teamId: current.teamId, callId: current.id, number: current.fromNumber,
        ownerSubject: live.allocation.personalOwnerSub })
      if (admission.status !== 'admitted' || admission.subject !== current.callerSubject
        || admission.tokenVersion !== current.callerTokenVersion) throw new Error('Telephone caller revoked')
      verifiedCaller = admission
    }
    if (!await verifySessionOccurrence(prisma, call.id, { source: 'telephone', agentId: current.agentId,
      organizationId: current.organizationId, teamId: current.teamId, responsibleUserId: authorizerId,
      responsibleSubject: origin.subject, effectiveActorId: current.agentId,
      standingAuthorizationId: live.grant.id, invokingSubject: current.initiatedBySubject,
      scope: [live.grant.id, current.allocationId, current.bindingRevision, current.direction, current.fromNumber,
        current.toNumber, current.providerCallSid, current.callerAccessScope, current.callerSubject,
        current.callerTokenVersion] }, create)) {
      throw new Error('Telephone call authority unavailable')
    }
    return verifiedCaller
  }
  const memberAdmission = await checkOccurrence(true)
  const agent = await prisma.agent.findFirst({ where: { id: call.agentId!, organizationId: call.organizationId,
    deletedAt: null }, select: { id: true, name: true, systemPrompt: true, agentKind: true,
      visibility: true, systemManaged: true, speakingStyle: true } })
  if (!agent) throw new Error('Telephone agent unavailable')
  const context = await loadTelephoneCallerContext(prisma, call)
  const viewer = context.viewerUserId
  const memberCore = viewer && memberAdmission
    ? await voiceAgentCore(agent, () => readTelephoneAgentCore(prisma, input.files, memberAdmission!, viewer, agent.id))
    : null
  const tools = telephoneToolDeclarations(context, call)
  await recordPhoneStreamEvidence(prisma, call.id, 'start', false)
  await twilioLimitVoiceCall(sms.provider, { sid: call.providerCallSid, from: call.fromNumber,
    to: call.toNumber, maxDurationSeconds: saved.maxDurationSeconds })
  await reconcilePhoneBilling(prisma, call.id)
  // Twilio counts the prepaid time from the answer, which can precede the stream.
  const started = await prisma.phoneCall.findUniqueOrThrow({ where: { id: call.id } })
  const answeredAt = Math.min(started.answeredAt?.getTime() ?? Date.now(),
    started.streamClaimedAt?.getTime() ?? Date.now())
  // Each Ledger session of this call is separately signed and admitted.
  const verifyCurrentCall = async () => {
    await checkOccurrence()
    if (context.viewerUserId || context.threadId) {
      const live = await resolveTelephoneCallerScope(prisma, call)
      if (live.viewerUserId !== context.viewerUserId || live.threadId !== context.threadId) {
        throw new Error('Telephone conversation access changed')
      }
    }
  }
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
  const bridge = await createLedgerTelephoneBridge({ openSocket, requireOccurrence: verifyCurrentCall,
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
      const currentCall = await prisma.phoneCall.findUnique({ where: { id: call.id }, select: { transfer: true } })
      const transfer = parsePhoneCallTransfer(currentCall?.transfer)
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
    void verifyCurrentCall()
      .catch(async () => { await bridge.close() })
      .finally(() => { checking = false })
      .catch(() => undefined)
  }, 15_000)
  authorityTimer.unref()
  return { receive: bridge.receive, close: async signedStop => {
    clearInterval(authorityTimer)
    if (signedStop) await recordPhoneStreamEvidence(prisma, call.id, 'stop').catch(() => undefined)
    await bridge.close()
  } }
}
