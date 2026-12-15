import { Prisma, type PrismaClient } from '@prisma/client'
import { selectedTeamIdOf,writeAuditEntryInTransaction } from '@nessie/db'
import { consumeActorHumanAuthority,UoaOrgRequestRejectedError,UoaOrgRequestUnavailableError } from '@nessie/runtime'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { isPreparedPrivateMailboxRecipient,type PreparedPrivateMailboxRecipients } from './private-mailbox-recipients.js'
import { MailAutomationStoredSettingsSchema } from '@nessie/schemas'

import { grantOwnerAssistantMailboxAccess } from './mailbox-agent-access.js'
import { MailboxConnectionError } from './mailbox-connections.js'
import { deleteProgramMailboxGrants } from './program-mailbox-grants.js'

/** Ownership is personal: administration standing cannot substitute for it. */
export const requirePrivateMailboxOwner = async (
  prisma: PrismaClient,
  input: { connectionId: string; organizationId: string; ownerUserId: string },
) => {
  const connection = await prisma.mailboxConnection.findFirst({ where: {
    id: input.connectionId, organizationId: input.organizationId,
    ownerUserId: input.ownerUserId, teamId: null,
  } })
  if (!connection) throw new MailboxConnectionError('connection_not_found', 'That private mailbox is not yours.')
  return connection
}

/**
 * The same row lock as final SMTP admission. Previously admitted provider work
 * may finish; no captured old-owner request can be admitted after this commits.
 * Credentials stay sealed and send receipts retain their original attribution.
 */
export const transferPrivateMailbox = async (
  prisma: PrismaClient,
  input: {
    connectionId: string
    organizationId: string
    ownerUserId: string
    recipientUserId: string
    teamId: string
    requestId: string
  },
  deps: { authorizeRecipient: () => Promise<boolean>; actorContext?:AuthorizedActionContext;
    recipients?:PreparedPrivateMailboxRecipients },
): Promise<void> => {
  const connection = await requirePrivateMailboxOwner(prisma, input)
  if (input.recipientUserId === input.ownerUserId || !await deps.authorizeRecipient()) {
    throw new MailboxConnectionError('not_permitted', 'Choose another current member of this team.')
  }
  await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM mailbox_connections WHERE id = ${connection.id}::uuid FOR UPDATE`
    const organization = await tx.organization.findUnique({
      where: { id: input.organizationId }, select: { externalOrgId: true },
    })
    if (organization?.externalOrgId) {
      const actor=deps.actorContext
      if (!actor || actor.actor.actorType!=='user' || actor.actor.actorId!==input.ownerUserId
        || actor.tenant.organizationId!==input.organizationId || selectedTeamIdOf(actor.tenant)!==input.teamId) {
        throw new UoaOrgRequestRejectedError('UOA_SESSION_REQUIRED',403)
      }
      const decision=await consumeActorHumanAuthority(tx,actor)
      if (decision.status==='unavailable') throw new UoaOrgRequestUnavailableError('UOA_AUTHORITY_UNAVAILABLE')
      if (decision.status!=='allowed' || decision.entitlements.kind!=='uoa'
        || !decision.entitlements.teamIds.includes(input.teamId)) {
        throw new UoaOrgRequestRejectedError('UOA_SESSION_REQUIRED',403)
      }
      if (!isPreparedPrivateMailboxRecipient(deps.recipients,actor,input.recipientUserId)) {
        throw new MailboxConnectionError('not_permitted','Choose another current member of this team.')
      }
    }
    const recipient = organization?.externalOrgId ? null : await tx.organizationMember.findUnique({
      where: { organizationId_userId: {
        organizationId: input.organizationId, userId: input.recipientUserId,
      } }, select: { deactivatedAt: true },
    })
    const localTeamMember = organization?.externalOrgId ? true : await tx.teamMember.findUnique({
      where: { teamId_userId: { teamId: input.teamId, userId: input.recipientUserId } },
      select: { userId: true },
    })
    if (!organization?.externalOrgId && (!recipient || recipient.deactivatedAt || !localTeamMember)) {
      throw new MailboxConnectionError('not_permitted', 'Choose another current member of this team.')
    }
    const current = await tx.mailboxConnection.findFirst({ where: {
      id: connection.id, ownerUserId: input.ownerUserId, ownershipRevision: connection.ownershipRevision,
    }, select: { mailAutomationSettings: true } })
    const settings = MailAutomationStoredSettingsSchema.safeParse(current?.mailAutomationSettings)
    const routingIds = settings.success
      ? Object.values(settings.data.teams).flatMap((team) => Object.values(team.routingTriggerIds)) : []
    const changed = await tx.mailboxConnection.updateMany({ where: {
      id: connection.id, organizationId: input.organizationId,
      ownerUserId: input.ownerUserId, teamId: null,
      ownershipRevision: connection.ownershipRevision,
    }, data: {
      ownerUserId: input.recipientUserId,
      authorizationOrigin: Prisma.DbNull,
      ownershipRevision: { increment: 1 },
      eventClaimId: null, eventLeaseUntil: null, eventRetryAt: null,
      eventMode: null, mailStatus: null, lastMailCheckAt: null, lastMailReconciledAt: null,
      mailAutomationSettings: {}, mailFolderStatus: {},
    } })
    if (changed.count !== 1) {
      throw new MailboxConnectionError('connection_not_found', 'That private mailbox is no longer yours.')
    }
    if (routingIds.length) await tx.agentTrigger.updateMany({ where: {
      id: { in: routingIds }, AND: [
        { config: { path: ['createdByUserId'], equals: input.ownerUserId } },
        { config: { path: ['mailboxRouting', 'accountId'], equals: connection.id } },
      ],
    }, data: { enabled: false } })
    await tx.mailboxConnectionAgentAccess.deleteMany({ where: { connectionId: connection.id } })
    // The previous owner's choices end here; the new owner's assistant starts allowed, as on a connect.
    await grantOwnerAssistantMailboxAccess(tx, { connectionId: connection.id,
      organizationId: input.organizationId, ownerUserId: input.recipientUserId, source: 'mailbox' })
    // Connected programs' selections belonged to the previous owner's consent.
    await deleteProgramMailboxGrants(tx, { mailboxConnectionId: connection.id })
    await writeAuditEntryInTransaction(tx, {
      action: 'mailbox.connection.transferred', actorId: input.ownerUserId, actorType: 'user',
      organizationId: input.organizationId, teamId: input.teamId, outcome: 'success',
      resourceType: 'mailbox_connection', resourceId: connection.id, requestId: input.requestId,
      metadata: {
        previousOwnerUserId: input.ownerUserId, ownerUserId: input.recipientUserId,
        ownershipRevision: connection.ownershipRevision + 1,
      },
    })
  })
}

/** Refuse results from an old captured private connection, including away/back transfers. */
export const isPrivateMailboxOwnershipCurrent = async (
  prisma: PrismaClient,
  connection: { id: string; ownerUserId: string | null; organizationId: string; ownershipRevision: number },
): Promise<boolean> => {
  if (!connection.ownerUserId) return true
  return await prisma.mailboxConnection.findFirst({ where: {
    id: connection.id, organizationId: connection.organizationId, teamId: null, status: 'active',
    ownerUserId: connection.ownerUserId, ownershipRevision: connection.ownershipRevision,
  }, select: { id: true } }) !== null
}
