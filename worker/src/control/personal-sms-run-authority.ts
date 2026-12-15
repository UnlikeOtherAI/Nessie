import { personalVoiceBookingAuthorized } from './personal-voice-booking-authority.js'
import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { resolveLiveEntitlementDecision } from '@nessie/runtime'
import { personalSmsOwnerHome, personalSmsScope, smsAgentGrantAuthorized } from '@nessie/team-admin'
import { PERSONAL_SMS_OWNER_PURPOSE, PERSONAL_SMS_REPLY_LIFETIME_MS } from './personal-sms-owner-run.js'
import { personalSmsAdmissionCurrent } from './personal-sms-admission.js'
import { PERSONAL_SMS_BOOKING_PURPOSE } from './personal-sms-booking.js'

/** Recheck the product delegation and UOA owner before a queued turn or any tool can act. */
export const personalSmsRunAuthorized = async (prisma: PrismaClient, input: {
  actorContext: AuthorizedActionContext; runId: string; agentId: string; threadId: string
}): Promise<boolean> => {
  if (!await personalVoiceBookingAuthorized(prisma, input)) return false
  const booking = input.actorContext.actionContext.purpose === PERSONAL_SMS_BOOKING_PURPOSE
  if (!booking && input.actorContext.actionContext.purpose !== PERSONAL_SMS_OWNER_PURPOSE) return true
  const operation = await prisma.smsOperation.findFirst({ where: { kind: booking ? 'personal_booking' : 'personal_inference',
    organizationId: input.actorContext.tenant.organizationId,
    input: { path: ['runId'], equals: input.runId } } })
  const binding = operation?.input as Record<string, unknown> | undefined
  if (!binding || binding.agentId !== input.agentId || binding.threadId !== input.threadId
    || typeof binding.receiptId !== 'string') return false
  const receipt = await prisma.smsReceipt.findUnique({ where: { id: binding.receiptId },
    include: { allocation: { include: { endpoint: true } } } })
  const allocation = receipt?.allocation
  if (!receipt || !allocation || personalSmsScope(receipt, allocation) !== (booking ? 'personal_guest' : 'personal_owner')
    || Date.now() - receipt.receivedAt.getTime() >= PERSONAL_SMS_REPLY_LIFETIME_MS) return false
  const endpoint = allocation.endpoint
  if (!await personalSmsAdmissionCurrent({ organizationId: endpoint.organizationId, teamId: endpoint.teamId,
    ownerSubject: receipt.personalOwnerSub, subject: receipt.senderSubject!,
    tokenVersion: receipt.senderTokenVersion!, fields: receipt.fields })) return false
  const home = await personalSmsOwnerHome(prisma, { organizationId: endpoint.organizationId,
    teamId: endpoint.teamId, ownerSubject: receipt.personalOwnerSub! })
  if (!home || input.actorContext.actionContext.effectiveUserId !== home.ownerUserId
    || input.actorContext.tenant.teamId !== endpoint.teamId
    || input.actorContext.actionContext.uoaIdentity?.subject !== receipt.personalOwnerSub) return false
  if (booking && input.agentId !== home.agentId) return false
  const responderId = booking ? binding.responderId : input.agentId
  if (typeof responderId !== 'string') return false
  const delegate = await prisma.commsEndpointAgentAccess.findUnique({ where: {
    endpointId_agentId: { endpointId: endpoint.id, agentId: responderId } } })
  if (!delegate || delegate.mode !== 'auto' || delegate.grantedByUserId !== operation?.actorUserId
    || delegate.updatedAt.toISOString() !== binding.delegateRevision) return false
  const link = await prisma.productAccountLink.findUnique({ where: { organizationId_userId_productSlug: {
    organizationId: endpoint.organizationId, userId: home.ownerUserId, productSlug: 'nessie' } } })
  if (link?.status !== 'linked' || link.uoaSub !== receipt.personalOwnerSub
    || link.uoaTokenVersion !== input.actorContext.actionContext.uoaIdentity?.tokenVersion) return false
  if (booking) {
    const sender = await prisma.user.findUnique({ where: { uoaSub: receipt.senderSubject! }, select: { id: true } })
    if (!sender) return false
    const senderLink = await prisma.productAccountLink.findUnique({ where: { organizationId_userId_productSlug: {
      organizationId: endpoint.organizationId, userId: sender.id, productSlug: 'nessie' } } })
    const senderAccess = await resolveLiveEntitlementDecision(prisma, { organizationId: endpoint.organizationId,
      userId: sender.id, allowStoredIdentity: true })
    if (senderLink?.status !== 'linked' || senderLink.uoaTokenVersion !== receipt.senderTokenVersion
      || senderAccess.status !== 'allowed' || senderAccess.entitlements.kind !== 'uoa'
      || !senderAccess.entitlements.teamIds.includes(endpoint.teamId)) return false
  } else if (link.uoaTokenVersion !== receipt.senderTokenVersion) return false
  const access = await resolveLiveEntitlementDecision(prisma, { organizationId: endpoint.organizationId,
    userId: home.ownerUserId, allowStoredIdentity: true })
  return access.status === 'allowed' && access.entitlements.kind === 'uoa'
    && access.entitlements.teamIds.includes(endpoint.teamId)
    && await smsAgentGrantAuthorized(prisma, { endpointId: endpoint.id,
      organizationId: endpoint.organizationId, grantedByUserId: delegate.grantedByUserId })
}
