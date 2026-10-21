import type { PhoneCall, PrismaClient } from '@prisma/client'
import { uoaTelephoneService, type TelephoneLookup } from './uoa-telephone-service.js'

/** Pin UOA's lower-assurance registered caller decision to one signed Twilio call. */
export const admitRegisteredCallerId = async (input: {
  prisma: PrismaClient; call: PhoneCall; lookup: TelephoneLookup;
  ownerSubject?: string | null
  service: Pick<ReturnType<typeof uoaTelephoneService>, 'callAdmission'>
}): Promise<boolean> => {
  const { prisma, call, lookup, service } = input
  if (call.direction !== 'inbound' || call.endedAt || lookup.match?.state !== 'verified') return false
  if (!['unstarted', 'registered_caller_id'].includes(call.proofState)
    || (call.callerSubject && call.callerSubject !== lookup.match.subject)) return false
  const admission = await service.callAdmission({ organizationId: call.organizationId,
    teamId: call.teamId, callId: call.id, number: call.fromNumber,
    ownerSubject: input.ownerSubject })
  if (admission.status !== 'admitted' || admission.subject !== lookup.match.subject
    || (input.ownerSubject && admission.ownerActive !== true)
    || admission.organisationId !== call.organizationId || admission.teamId !== call.teamId
    || admission.callId !== call.id || Date.parse(admission.expiresAt) <= Date.now()
    || (call.callerTokenVersion !== null
      && call.callerTokenVersion !== admission.tokenVersion)) return false
  const saved = await prisma.phoneCall.updateMany({ where: {
    id: call.id, accountSid: call.accountSid, providerCallSid: call.providerCallSid,
    proofState: call.proofState, callerSubject: call.callerSubject,
    callerTokenVersion: call.callerTokenVersion, endedAt: null,
  }, data: { proofState: 'registered_caller_id', callerSubject: admission.subject,
    callerTokenVersion: admission.tokenVersion,
    callerProofExpiresAt: new Date(admission.expiresAt) } })
  if (saved.count === 1) return true
  const winner = await prisma.phoneCall.findUnique({ where: { id: call.id } })
  return winner?.proofState === 'registered_caller_id'
    && winner.callerSubject === admission.subject
    && winner.callerTokenVersion === admission.tokenVersion
    && Boolean(winner.callerProofExpiresAt && winner.callerProofExpiresAt > new Date())
}
