import { randomUUID } from 'node:crypto'
import type { PrismaClient } from '@prisma/client'
import { writeAuditEntryInTransaction } from '@nessie/db'
import { SetMailSyncSettingsSchema, type AccountKind,
  type AuthorizedActionContext, type MailSyncSettings } from '@nessie/schemas'
import { withMailConnectionSettingsAccess, type MailConnectionSettingsViewer } from './mail-connection-settings-access.js'

/** One UI/tool writer: live selected-team authority and current connection ownership. */
export const mailSyncSettings = async (
  prisma: PrismaClient, viewer: MailConnectionSettingsViewer, target: { id: string; kind: AccountKind },
  write?: { pollIntervalMinutes: number | null }, actor?: AuthorizedActionContext,
): Promise<MailSyncSettings | 'forbidden' | null> => {
  if (write) write = SetMailSyncSettingsSchema.parse(write)
  return withMailConnectionSettingsAccess(prisma, viewer, target, actor, async (tx, access) => {
    if (write && !access.canManage) return 'forbidden' as const
    if (write) {
      const updated = access.kind === 'comms'
        ? await tx.commsConnection.updateMany({ where: access.commsWhere, data: write })
        : await tx.mailboxConnection.updateMany({ where: access.mailboxWhere, data: write })
      if (updated.count !== 1) return null
      await writeAuditEntryInTransaction(tx, { organizationId: viewer.organizationId, teamId: viewer.teamId,
        actorType: 'user', actorId: viewer.userId, action: 'mail.sync.settings.updated',
        resourceType: `${access.kind}_connection`, resourceId: access.id, outcome: 'success',
        requestId: randomUUID(), metadata: { pollIntervalMinutes: write.pollIntervalMinutes } })
    }
    return { pollIntervalMinutes: write ? write.pollIntervalMinutes : access.pollIntervalMinutes,
      defaultPollIntervalMinutes: 10, canManage: access.canManage }
  })
}
