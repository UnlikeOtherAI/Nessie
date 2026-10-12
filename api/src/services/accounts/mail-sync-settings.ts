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
  const where = target.kind === 'comms'
    ? { id: target.id, organizationId, ownerUserId: viewer.userId, teamId: viewer.teamId }
    : { id: target.id, organizationId, ...(account.owner.kind === 'team'
      ? { ownerUserId: null, teamId: viewer.teamId } : { ownerUserId: viewer.userId }) }
  return prisma.$transaction(async (tx) => {
    // Guard the write again: ownership can change after the account projection.
    const args = { where, select: { pollIntervalMinutes: true } }
    const row = target.kind === 'comms'
      ? await tx.commsConnection.findFirst(args) : await tx.mailboxConnection.findFirst(args)
    if (!row) return null
    if (write) {
      const updated = target.kind === 'comms'
        ? await tx.commsConnection.updateMany({ where, data: write })
        : await tx.mailboxConnection.updateMany({ where, data: write })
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
