import type { PhoneCall, PrismaClient } from '@prisma/client'
import { createUoaSmsRuntime, sendPrivateVerificationSms,
  type CommsSmsRuntime, type SmsPrepaidAuthority } from '@nessie/team-admin'
import { telephoneVerificationSender } from './phone-profile.js'
import { uoaTelephoneService } from './uoa-telephone-service.js'

/** Claim the call before issuing a code so Twilio retries cannot create a second SMS. */
export const startInboundCallProof = async (input: {
  prisma: PrismaClient; sms: CommsSmsRuntime; call: PhoneCall;
  service: Pick<ReturnType<typeof uoaTelephoneService>, 'startProof' | 'reserveProofSms'>
}): Promise<string | null> => {
  const { prisma, sms, call, service } = input
  if (call.direction !== 'inbound' || call.endedAt || call.proofState !== 'unstarted') return null
  const claimed = await prisma.phoneCall.updateMany({ where: {
    id: call.id, proofState: 'unstarted', endedAt: null,
  }, data: { proofState: 'starting' } })
  if (claimed.count !== 1) return null
  try {
    const sender = await telephoneVerificationSender(prisma, sms,
      call.organizationId, call.teamId, call.fromNumber)
    const challenge = await service.startProof({ organizationId: call.organizationId,
      teamId: call.teamId, callId: call.id, number: call.fromNumber })
    if (challenge.status !== 'challenge') {
      await prisma.phoneCall.updateMany({ where: { id: call.id, proofState: 'starting' },
        data: { proofState: 'unavailable' } })
      return null
    }
    if (challenge.delivery.number !== call.fromNumber) throw new Error('Telephone proof destination changed')
    const machine = createUoaSmsRuntime()
    if (!machine) throw new Error('SMS payment authority unavailable')
    const prepaid: SmsPrepaidAuthority = { ...machine, reserve: (binding) =>
      service.reserveProofSms({ organizationId: call.organizationId, teamId: call.teamId,
        callId: call.id, number: call.fromNumber, challengeId: challenge.challengeId, binding }) }
    const saved = await prisma.phoneCall.updateMany({ where: {
      id: call.id, proofState: 'starting', endedAt: null,
    }, data: { proofChallengeId: challenge.challengeId } })
    if (saved.count !== 1) return null
    await sendPrivateVerificationSms({ prisma, provider: sms.provider, prepaid,
      organizationId: call.organizationId, teamId: call.teamId, actorUserId: null,
      kind: 'call_proof_verification', numberId: sender.numberId,
      destination: call.fromNumber, code: challenge.delivery.code,
      challengeId: challenge.challengeId, authorizeDestination: sender.authorizeDestination })
    const ready = await prisma.phoneCall.updateMany({ where: {
      id: call.id, proofState: 'starting', proofChallengeId: challenge.challengeId, endedAt: null,
    }, data: { proofState: 'sent' } })
    return ready.count === 1 ? challenge.challengeId : null
  } catch {
    await prisma.phoneCall.updateMany({ where: { id: call.id, proofState: 'starting' },
      data: { proofState: 'unavailable' } })
    return null
  }
}

/** Successful possession proof is bound to this call, selected team and short UOA expiry. */
export const verifyInboundCallProof = async (input: {
  prisma: PrismaClient; service: Pick<ReturnType<typeof uoaTelephoneService>, 'verifyProof'>;
  callId: string; challengeId: string
  code: string; accountSid: string; callSid: string; from: string; to: string
}): Promise<'verified' | 'invalid' | 'unavailable'> => {
  const { prisma, service } = input
  const call = await prisma.phoneCall.findUnique({ where: { id: input.callId } })
  if (!call || call.direction !== 'inbound' || call.accountSid !== input.accountSid
    || call.providerCallSid !== input.callSid || call.fromNumber !== input.from
    || call.toNumber !== input.to || call.endedAt || call.proofState !== 'sent'
    || call.proofChallengeId !== input.challengeId) return 'unavailable'
  if (!/^[0-9]{6}$/.test(input.code)) return 'invalid'
  const result = await service.verifyProof({ organizationId: call.organizationId,
    teamId: call.teamId, callId: call.id, number: call.fromNumber,
    challengeId: input.challengeId, code: input.code })
  if (result.status !== 'verified') return result.status === 'invalid' ? 'invalid' : 'unavailable'
  if (result.organisationId !== call.organizationId || result.teamId !== call.teamId
    || result.callId !== call.id || Date.parse(result.expiresAt) <= Date.now()) return 'unavailable'
  const updated = await prisma.phoneCall.updateMany({ where: {
    id: call.id, proofState: 'sent', proofChallengeId: input.challengeId, endedAt: null,
  }, data: { proofState: 'verified', callerSubject: result.subject,
    callerTokenVersion: result.tokenVersion, callerProofExpiresAt: new Date(result.expiresAt) } })
  return updated.count === 1 ? 'verified' : 'unavailable'
}
