import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { writeAuditEntryInTransaction } from '@nessie/db'
import { captureWhatsAppManager, WhatsAppConnectError } from './whatsapp-connect-authority.js'
import { readWhatsAppConnect, whatsappConnectScope } from './whatsapp-connect.js'

/** An explicit new consent may renew authority; no browser refresh or background worker does so. */
export const recoverWhatsAppConnect = async (prisma: PrismaClient, actor: AuthorizedActionContext,
  id: string, retryRefused: boolean) => {
  const scope = whatsappConnectScope(actor)
  await prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM comms_whatsapp_connect_sessions WHERE id = ${id}::uuid
      AND organization_id = ${scope.organizationId}::uuid AND team_id = ${scope.teamId}::uuid
      AND user_id = ${scope.userId}::uuid FOR UPDATE`
    const session = await tx.commsWhatsAppConnectSession.findFirst({ where: { id, ...scope },
      include: { sender: { include: { business: true } } } })
    if (!session || session.state !== 'registering' || !session.sender) throw new WhatsAppConnectError('NOT_FOUND', 404)
    const authority = await captureWhatsAppManager(tx, scope, actor)
    const sender = session.sender
    const business = sender.business
    const now = new Date()
    if (sender.leaseUntil && sender.leaseUntil > now || business.leaseUntil && business.leaseUntil > now) {
      throw new WhatsAppConnectError('REGISTRATION_IN_PROGRESS')
    }
    if (retryRefused && !((sender.state === 'failed' && !sender.providerSenderSid)
      || (business.state === 'failed' && !business.accountSid))) {
      throw new WhatsAppConnectError('REGISTRATION_NOT_RETRYABLE')
    }
    await writeAuditEntryInTransaction(tx, {
      ...scope, actorType: 'user', actorId: scope.userId, action: 'comms.connection.capabilities_changed',
      resourceType: 'whatsapp_onboarding', resourceId: id, outcome: 'success', requestId: actor.actionContext.requestId,
      metadata: { phase: retryRefused ? 'retry_after_provider_refusal' : 'authority_renewed',
        senderFailureCode: sender.failureCode, senderAttemptedAt: sender.createAttemptedAt?.toISOString() ?? null,
        accountFailureCode: business.failureCode,
        accountAttemptedAt: business.createAttemptedAt?.toISOString() ?? null },
    })
    if (retryRefused && business.state === 'failed' && !business.accountSid) {
      await tx.commsWhatsAppBusiness.update({ where: { id: business.id }, data: {
        state: 'new', createAttemptedAt: null, failureCode: null, checkedAt: null,
      } })
    }
    await tx.commsWhatsAppConnectSession.update({ where: { id }, data: { authorizationOrigin: authority } })
    await tx.commsWhatsAppSender.update({ where: { id: sender.id }, data: { checkedAt: null, failureCode: null,
      ...(retryRefused && sender.state === 'failed' && !sender.providerSenderSid
        ? { state: 'new', createAttemptedAt: null } : {}),
    } })
  })
  return readWhatsAppConnect(prisma, actor, id)
}
