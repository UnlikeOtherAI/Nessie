import type { PrismaClient } from '@prisma/client'
import { parsePhoneVoiceBinding } from '@nessie/db'
import { resolveLiveEntitlementDecision } from '@nessie/runtime'
import { personalSmsOwnerHome } from './personal-sms-scope.js'
import { captureRunBillingOrigin } from './run-billing-origin.js'
import { createTelephoneCallAdmission } from './telephone-call-admission.js'
import { loadTelephoneRoutingSettings } from './telephone-sms-admission.js'

export type PersonalVoiceGuestBinding = {
  callId: string; callerSubject: string; callerTokenVersion: number; ownerSubject: string
  bindingRevision: number; responderId: string; allocationId: string
}

/** An ended call may leave an owner review request, never an active guest tool session. */
export const resolvePersonalVoiceGuest = async (prisma: PrismaClient, input: {
  organizationId: string; teamId: string; binding: PersonalVoiceGuestBinding; active: boolean
}, deps: { admission?: ReturnType<typeof createTelephoneCallAdmission>;
  ownerAccess?: typeof resolveLiveEntitlementDecision } = {}) => {
  const { binding } = input
  const call = await prisma.phoneCall.findFirst({ where: { id: binding.callId,
    organizationId: input.organizationId, teamId: input.teamId } })
  if (!call || call.direction !== 'inbound' || call.callerAccessScope !== 'personal_guest'
    || call.callerSubject !== binding.callerSubject || call.callerTokenVersion !== binding.callerTokenVersion
    || call.agentId !== binding.responderId || call.allocationId !== binding.allocationId
    || call.bindingRevision !== binding.bindingRevision || !call.billingReservationId
    || !['verified', 'registered_caller_id'].includes(call.proofState)
    || Date.now() - call.createdAt.getTime() >= 24 * 60 * 60_000
    || (input.active && (call.endedAt || call.billingState !== 'reserved' || !call.streamSid
      || !call.callerProofExpiresAt || call.callerProofExpiresAt <= new Date()))) return null
  const allocation = await prisma.smsAllocation.findFirst({ where: { id: binding.allocationId,
    endedAt: null, endpoint: { organizationId: input.organizationId, teamId: input.teamId } } })
  const voiceBinding = parsePhoneVoiceBinding(allocation?.voiceBinding)
  if (!allocation || allocation.personalOwnerSub !== binding.ownerSubject
    || binding.ownerSubject === binding.callerSubject
    || (voiceBinding && (voiceBinding.agentId !== binding.responderId
      || voiceBinding.revision !== binding.bindingRevision || !voiceBinding.inboundEnabled))) {
    return null
  }
  const admission = await (deps.admission ?? createTelephoneCallAdmission(loadTelephoneRoutingSettings()))({
    organizationId: input.organizationId, teamId: input.teamId, callId: call.id,
    number: call.fromNumber, ownerSubject: binding.ownerSubject,
  })
  if (admission.status !== 'admitted' || admission.ownerActive !== true
    || admission.subject !== binding.callerSubject || admission.tokenVersion !== binding.callerTokenVersion) return null
  const home = await personalSmsOwnerHome(prisma, { organizationId: input.organizationId,
    teamId: input.teamId, ownerSubject: binding.ownerSubject })
  if (!home || (!voiceBinding && binding.responderId !== home.agentId)) return null
  const responder = await prisma.agent.findFirst({ where: { id: binding.responderId,
    organizationId: input.organizationId, deletedAt: null, OR: [
      { id: home.agentId }, { teamId: input.teamId, agentKind: 'shared', visibility: 'team' },
    ] }, select: { id: true } })
  if (!responder) return null
  const owner = await captureRunBillingOrigin(prisma, { organizationId: input.organizationId,
    teamId: input.teamId, grantorUserId: home.ownerUserId })
  if (!owner?.uoaIdentity || owner.uoaIdentity.subject !== binding.ownerSubject) return null
  const access = await (deps.ownerAccess ?? resolveLiveEntitlementDecision)(prisma, {
    organizationId: input.organizationId,
    userId: home.ownerUserId, allowStoredIdentity: true })
  if (access.status !== 'allowed' || access.entitlements.kind !== 'uoa'
    || !access.entitlements.teamIds.includes(input.teamId)) return null
  return { call, allocation, home, ownerIdentity: owner.uoaIdentity }
}
