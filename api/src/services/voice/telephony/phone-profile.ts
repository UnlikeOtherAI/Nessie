import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { sendProfileVerificationSms, smsDestinationCountry, smsReplyDependencies,
  type CommsSmsRuntime } from '@nessie/team-admin'
import { humanSmsPrepaid } from '../../comms/sms-send.js'
import { createUoaBillingClient } from '../../uoa-billing-client.js'
import { uoaTelephoneProfile } from '../../uoa-telephone-profile.js'

export class TelephoneProfileError extends Error {
  constructor(readonly code: string, readonly status: number) {
    super(code)
    this.name = 'TelephoneProfileError'
  }
}

const activeSenders = async (prisma: PrismaClient, sms: CommsSmsRuntime | null,
  organizationId: string, teamId: string, country?: string) => {
  if (!sms) return []
  return prisma.smsNumber.findMany({ where: {
    organizationId, accountSid: sms.provider.config.accountSid, status: 'active',
    routingReady: true, registrationReady: true, serviceSid: { not: null },
    ...(country ? { country } : {}),
    allocations: { some: { endedAt: null, endpoint: { teamId, status: 'active' } } },
  }, orderBy: { createdAt: 'asc' }, select: { id: true } })
}

/** The profile belongs to UOA; the availability bit is selected-team Nessie telephony state. */
export const readTelephoneProfile = async (prisma: PrismaClient, sms: CommsSmsRuntime | null,
  actor: AuthorizedActionContext) => {
  const client = await createUoaBillingClient(prisma, actor)
  const phone = await uoaTelephoneProfile(client).read()
  const candidate = phone.phone?.pendingNumber ?? phone.phone?.number
  const country = candidate && sms
    ? await smsDestinationCountry(sms.provider, candidate).catch(() => null) : null
  if (!country) return { ...phone, canVerify: false }
  const senders = await activeSenders(prisma, sms, actor.tenant.organizationId,
    actor.tenant.teamId ?? actor.actionContext.teamId ?? '', country)
  return { ...phone, canVerify: senders.length > 0 }
}

/** Never expose the issued six digits to the browser, a Clients conversation, or an agent. */
export const startTelephoneVerification = async (prisma: PrismaClient, sms: CommsSmsRuntime | null,
  actor: AuthorizedActionContext, number: string) => {
  const teamId = actor.tenant.teamId ?? actor.actionContext.teamId
  if (!sms || !teamId) throw new TelephoneProfileError('TELEPHONE_SENDER_UNAVAILABLE', 409)
  const country = await smsDestinationCountry(sms.provider, number)
  const senders = await activeSenders(prisma, sms, actor.tenant.organizationId, teamId, country)
  const readiness = smsReplyDependencies(sms, { organizationId: actor.tenant.organizationId })
  let senderId: string | null = null
  for (const sender of senders) {
    if (await readiness.authorizeDestination({ numberId: sender.id, address: number, countries: [country] })) {
      senderId = sender.id
      break
    }
  }
  if (!senderId) throw new TelephoneProfileError('TELEPHONE_SENDER_UNAVAILABLE', 409)
  const verifiedSenderId = senderId
  const prepaid = await humanSmsPrepaid(prisma, sms, actor, teamId)
  const profile = uoaTelephoneProfile(await createUoaBillingClient(prisma, actor))
  const challenge = await profile.start(number)
  await sendProfileVerificationSms({ prisma, provider: sms.provider, prepaid,
    organizationId: actor.tenant.organizationId, teamId,
    actorUserId: actor.actor.actorId, numberId: verifiedSenderId,
    destination: challenge.delivery.number, code: challenge.delivery.code,
    challengeId: challenge.challengeId,
    authorizeDestination: () => readiness.authorizeDestination({
      numberId: verifiedSenderId, address: challenge.delivery.number, countries: [country],
    }),
  })
  return { challengeId: challenge.challengeId, expiresAt: challenge.expiresAt }
}

export const changeTelephoneProfile = async (prisma: PrismaClient, actor: AuthorizedActionContext,
  input: { action: 'set'; number: string }
    | { action: 'verify'; challengeId: string; code: string }
    | { action: 'visibility'; visibility: 'private' | 'team' }
    | { action: 'remove' }) => {
  const profile = uoaTelephoneProfile(await createUoaBillingClient(prisma, actor))
  switch (input.action) {
    case 'set': return profile.set(input.number)
    case 'verify': return profile.verify(input.challengeId, input.code)
    case 'visibility': return profile.visibility(input.visibility)
    case 'remove': return profile.remove()
  }
}
