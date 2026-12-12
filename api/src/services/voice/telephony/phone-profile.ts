import type { PrismaClient } from '@prisma/client'
import type { UoaAssuranceResolver } from '@nessie/runtime'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { z } from 'zod'
import { sendProfileVerificationSms, smsDestinationCountry, smsReplyDependencies,
  type CommsSmsRuntime } from '@nessie/team-admin'
import { humanSmsPrepaid } from '../../comms/sms-send.js'
import { createUoaBillingClient } from '../../uoa-billing-client.js'
import { uoaTelephoneProfile } from '../../uoa-telephone-profile.js'

export const TelephoneProfileNumber = z.string().regex(/^\+[1-9][0-9]{6,14}$/)
export const TelephoneProfileVisibility = z.enum(['private', 'team'])

type TelephoneProfileDeps = { prisma: PrismaClient; uoaAssuranceResolver?: UoaAssuranceResolver }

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

/** Choose a sender only after the same live provider and destination checks used for normal SMS. */
export const telephoneVerificationSender = async (prisma: PrismaClient, sms: CommsSmsRuntime,
  organizationId: string, teamId: string, number: string) => {
  const country = await smsDestinationCountry(sms.provider, number)
  const senders = await activeSenders(prisma, sms, organizationId, teamId, country)
  const readiness = smsReplyDependencies(sms, { organizationId })
  for (const sender of senders) {
    const authorizeDestination = () => readiness.authorizeDestination({
      numberId: sender.id, address: number, countries: [country],
    })
    if (await authorizeDestination()) return { numberId: sender.id, authorizeDestination }
  }
  throw new TelephoneProfileError('TELEPHONE_SENDER_UNAVAILABLE', 409)
}

/** The profile belongs to UOA; the availability bit is selected-team Nessie telephony state. */
export const readTelephoneProfile = async ({ prisma, uoaAssuranceResolver }: TelephoneProfileDeps,
  sms: CommsSmsRuntime | null, actor: AuthorizedActionContext) => {
  const client = await createUoaBillingClient(prisma, actor, { assuranceResolver: uoaAssuranceResolver })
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
export const startTelephoneVerification = async ({ prisma, uoaAssuranceResolver }: TelephoneProfileDeps,
  sms: CommsSmsRuntime | null, actor: AuthorizedActionContext, number: string) => {
  const teamId = actor.tenant.teamId ?? actor.actionContext.teamId
  if (!sms || !teamId) throw new TelephoneProfileError('TELEPHONE_SENDER_UNAVAILABLE', 409)
  const sender = await telephoneVerificationSender(prisma, sms,
    actor.tenant.organizationId, teamId, number)
  const prepaid = await humanSmsPrepaid(prisma, sms, actor, teamId, uoaAssuranceResolver)
  const profile = uoaTelephoneProfile(await createUoaBillingClient(prisma, actor,
    { assuranceResolver: uoaAssuranceResolver }))
  const { phone } = await profile.read()
  if (number !== (phone?.pendingNumber ?? phone?.number)) await profile.set(number)
  const challenge = await profile.start(number)
  await sendProfileVerificationSms({ prisma, provider: sms.provider, prepaid,
    organizationId: actor.tenant.organizationId, teamId,
    actorUserId: actor.actor.actorId, numberId: sender.numberId,
    destination: challenge.delivery.number, code: challenge.delivery.code,
    challengeId: challenge.challengeId,
    authorizeDestination: sender.authorizeDestination,
  })
  return { challengeId: challenge.challengeId, expiresAt: challenge.expiresAt }
}

export const changeTelephoneProfile = async ({ prisma, uoaAssuranceResolver }: TelephoneProfileDeps,
  actor: AuthorizedActionContext,
  input: { action: 'set'; number: string }
    | { action: 'verify'; challengeId: string; code: string }
    | { action: 'visibility'; visibility: 'private' | 'team' }
    | { action: 'remove' }) => {
  const profile = uoaTelephoneProfile(await createUoaBillingClient(prisma, actor,
    { assuranceResolver: uoaAssuranceResolver }))
  switch (input.action) {
    case 'set': return profile.set(input.number)
    case 'verify': return profile.verify(input.challengeId, input.code)
    case 'visibility': return profile.visibility(input.visibility)
    case 'remove': return profile.remove()
  }
}
