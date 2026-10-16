import { randomUUID } from 'node:crypto'
import type { Prisma, PrismaClient } from '@prisma/client'
import { writeAuditEntryInTransaction } from '@nessie/db'
import { prepareUoaEntitlementRead, resolveLiveEntitlementDecision,
  UoaEntitlementAuthorizationError } from '@nessie/runtime'
import { isAdminRole, SetMailSyncSettingsSchema, type AccountKind,
  type AuthorizedActionContext, type MailSyncSettings } from '@nessie/schemas'

type MailSyncViewer = { organizationId: string; teamId: string; userId: string; isManager: boolean }

/** One UI/tool writer: live selected-team authority and current connection ownership. */
export const mailSyncSettings = async (
  prisma: PrismaClient, viewer: MailSyncViewer, target: { id: string; kind: AccountKind },
  write?: { pollIntervalMinutes: number | null }, actor?: AuthorizedActionContext,
): Promise<MailSyncSettings | 'forbidden' | null> => {
  if (target.kind !== 'mailbox' && target.kind !== 'comms') return null
  if (actor && (actor.actor.actorType !== 'user' || actor.actor.actorId !== viewer.userId
    || actor.tenant.organizationId !== viewer.organizationId || actor.tenant.teamId !== viewer.teamId)) return null
  if (write) write = SetMailSyncSettingsSchema.parse(write)
  const principal = { organizationId: viewer.organizationId, userId: viewer.userId,
    uoaIdentity: actor?.actionContext.uoaIdentity }
  // Fetch UOA outside connection locks; consumption revalidates subject/epoch/team bindings.
  const preparedUoaRead = await prepareUoaEntitlementRead(prisma, principal)
  return prisma.$transaction(async (tx) => {
    if (target.kind === 'comms') {
      await tx.$queryRaw`SELECT id FROM comms_connections WHERE id = ${target.id}::uuid FOR UPDATE`
    } else await tx.$queryRaw`SELECT id FROM mailbox_connections WHERE id = ${target.id}::uuid FOR UPDATE`
    const decision = await resolveLiveEntitlementDecision(tx, principal, { preparedUoaRead })
    if (decision.status === 'unavailable') throw new UoaEntitlementAuthorizationError('unavailable')
    if (decision.status !== 'allowed') return null
    const live = decision.entitlements
    const member = live.kind === 'local' ? await tx.organizationMember.findUnique({ where: {
      organizationId_userId: { organizationId: viewer.organizationId, userId: viewer.userId },
    }, select: { role: true, deactivatedAt: true } }) : null
    if (live.kind === 'local' && (!member || member.deactivatedAt)) return null
    const manager = viewer.isManager && isAdminRole(live.kind === 'uoa' ? live.organizationRole : member!.role)
    const canReadTeam = live.kind === 'uoa' ? live.teamIds.includes(viewer.teamId)
      : manager || Boolean(await tx.teamMember.findFirst({ where: { userId: viewer.userId, teamId: viewer.teamId,
        team: { project: { organizationId: viewer.organizationId } } }, select: { teamId: true } }))
    if (live.kind === 'uoa' && !canReadTeam) return null
    const commsWhere: Prisma.CommsConnectionWhereInput = { id: target.id, organizationId: viewer.organizationId,
      ownerUserId: viewer.userId, teamId: viewer.teamId, provider: { in: ['google', 'microsoft'] } }
    const mailboxWhere: Prisma.MailboxConnectionWhereInput = {
      id: target.id, organizationId: viewer.organizationId, OR: [
      { ownerUserId: viewer.userId, teamId: null },
      ...(canReadTeam ? [{ ownerUserId: null, teamId: viewer.teamId }] : []),
    ] }
    const select = { pollIntervalMinutes: true, ownerUserId: true }
    const row = target.kind === 'comms' ? await tx.commsConnection.findFirst({ where: commsWhere, select })
      : await tx.mailboxConnection.findFirst({ where: mailboxWhere, select })
    if (!row) return null
    const canManage = row.ownerUserId === viewer.userId || row.ownerUserId === null && manager
    if (write && !canManage) return 'forbidden'
    if (write) {
      const updated = target.kind === 'comms'
        ? await tx.commsConnection.updateMany({ where: commsWhere, data: write })
        : await tx.mailboxConnection.updateMany({ where: mailboxWhere, data: write })
      if (updated.count !== 1) return null
      await writeAuditEntryInTransaction(tx, { organizationId: viewer.organizationId, teamId: viewer.teamId,
        actorType: 'user', actorId: viewer.userId, action: 'mail.sync.settings.updated',
        resourceType: `${target.kind}_connection`, resourceId: target.id, outcome: 'success',
        requestId: randomUUID(), metadata: { pollIntervalMinutes: write.pollIntervalMinutes } })
    }
    return { pollIntervalMinutes: write ? write.pollIntervalMinutes : row.pollIntervalMinutes,
      defaultPollIntervalMinutes: 10, canManage }
  })
}
