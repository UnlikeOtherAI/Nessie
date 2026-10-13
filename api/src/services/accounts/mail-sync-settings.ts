import { randomUUID } from 'node:crypto'
import { writeAuditEntryInTransaction } from '@nessie/db'
import type { PrismaClient } from '@prisma/client'
import type { AccountKind, MailSyncSettings } from '@nessie/schemas'
import { loadAccount } from './account-reads.js'
import type { AccountViewer } from './account-sources.js'

/** The account's existing owner/team boundary also owns its recovery cadence. */
export const mailSyncSettings = async (
  prisma: PrismaClient,
  viewer: AccountViewer,
  target: { id: string; kind: AccountKind },
  write?: { pollIntervalMinutes: number | null },
): Promise<MailSyncSettings | 'forbidden' | null> => {
  if (target.kind !== 'mailbox' && target.kind !== 'comms') return null
  const account = await loadAccount(prisma, viewer, target)
  if (!account || account.purpose !== 'mail') return null
  const canManage = account.owner.kind === 'person' ? account.owner.isViewer
    : account.owner.kind === 'team' && viewer.isManager
  if (write && !canManage) return 'forbidden'
  const organizationId = viewer.organizationId
  const commsWhere = { id: target.id, organizationId, ownerUserId: viewer.userId, teamId: viewer.teamId }
  const mailboxWhere = { id: target.id, organizationId, ...(account.owner.kind === 'team'
    ? { ownerUserId: null, teamId: viewer.teamId } : { ownerUserId: viewer.userId }) }
  return prisma.$transaction(async (tx) => {
    // Guard the write again: ownership can change after the account projection.
    const select = { pollIntervalMinutes: true }
    const row = target.kind === 'comms'
      ? await tx.commsConnection.findFirst({ where: commsWhere, select })
      : await tx.mailboxConnection.findFirst({ where: mailboxWhere, select })
    if (!row) return null
    if (write) {
      const updated = target.kind === 'comms'
        ? await tx.commsConnection.updateMany({ where: commsWhere, data: write })
        : await tx.mailboxConnection.updateMany({ where: mailboxWhere, data: write })
      if (updated.count !== 1) return null
      await writeAuditEntryInTransaction(tx, {
        organizationId, teamId: viewer.teamId, actorType: 'user', actorId: viewer.userId,
        action: 'mail.sync.settings.updated', resourceType: `${target.kind}_connection`,
        resourceId: target.id, outcome: 'success', requestId: randomUUID(),
        metadata: { pollIntervalMinutes: write.pollIntervalMinutes },
      })
    }
    return { pollIntervalMinutes: write ? write.pollIntervalMinutes : row.pollIntervalMinutes,
      defaultPollIntervalMinutes: 10, canManage }
  })
}
