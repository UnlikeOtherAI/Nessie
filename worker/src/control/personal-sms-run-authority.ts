import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { resolveLiveEntitlementDecision } from '@nessie/runtime'
import { personalSmsOwnerHome, personalSmsScope, smsAgentGrantAuthorized } from '@nessie/team-admin'
import { PERSONAL_SMS_OWNER_PURPOSE, PERSONAL_SMS_REPLY_LIFETIME_MS } from './personal-sms-owner-run.js'

/** Recheck the product delegation and UOA owner before a queued turn or any tool can act. */
export const personalSmsRunAuthorized = async (prisma: PrismaClient, input: {
  actorContext: AuthorizedActionContext; runId: string; agentId: string; threadId: string
}): Promise<boolean> => {
  if (input.actorContext.actionContext.purpose !== PERSONAL_SMS_OWNER_PURPOSE) return true
  const operation = await prisma.smsOperation.findFirst({ where: { kind: 'personal_inference',
    organizationId: input.actorContext.tenant.organizationId,
    input: { path: ['runId'], equals: input.runId } } })
  const binding = operation?.input as Record<string, unknown> | undefined
  if (!binding || binding.agentId !== input.agentId || binding.threadId !== input.threadId
    || typeof binding.receiptId !== 'string') return false
  const receipt = await prisma.smsReceipt.findUnique({ where: { id: binding.receiptId },
    include: { allocation: { include: { endpoint: true } } } })
  const allocation = receipt?.allocation
  if (!receipt || !allocation || personalSmsScope(receipt, allocation) !== 'personal_owner'
    || Date.now() - receipt.receivedAt.getTime() >= PERSONAL_SMS_REPLY_LIFETIME_MS) return false
  const endpoint = allocation.endpoint
  const home = await personalSmsOwnerHome(prisma, { organizationId: endpoint.organizationId,
    teamId: endpoint.teamId, ownerSubject: receipt.personalOwnerSub! })
  if (!home || input.actorContext.actionContext.effectiveUserId !== home.ownerUserId
    || input.actorContext.tenant.teamId !== endpoint.teamId
    || input.actorContext.actionContext.uoaIdentity?.subject !== receipt.senderSubject
    || input.actorContext.actionContext.uoaIdentity?.tokenVersion !== receipt.senderTokenVersion) return false
  const delegate = await prisma.commsEndpointAgentAccess.findUnique({ where: {
    endpointId_agentId: { endpointId: endpoint.id, agentId: input.agentId } } })
  if (!delegate || delegate.mode !== 'auto' || delegate.grantedByUserId !== operation?.actorUserId
    || delegate.updatedAt.toISOString() !== binding.delegateRevision) return false
  const link = await prisma.productAccountLink.findUnique({ where: { organizationId_userId_productSlug: {
    organizationId: endpoint.organizationId, userId: home.ownerUserId, productSlug: 'nessie' } } })
  if (link?.status !== 'linked' || link.uoaSub !== receipt.senderSubject
    || link.uoaTokenVersion !== receipt.senderTokenVersion) return false
  const access = await resolveLiveEntitlementDecision(prisma, { organizationId: endpoint.organizationId,
    userId: home.ownerUserId, allowStoredIdentity: true })
  return access.status === 'allowed' && access.entitlements.kind === 'uoa'
    && access.entitlements.teamIds.includes(endpoint.teamId)
    && await smsAgentGrantAuthorized(prisma, { endpointId: endpoint.id,
      organizationId: endpoint.organizationId, grantedByUserId: delegate.grantedByUserId })
}
