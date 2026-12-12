import { Prisma, type PrismaClient } from '@prisma/client'
import type { FileService } from '@nessie/runtime'

const HELD = ['spam', 'quarantine']

/** Spam and Quarantine are kept seven days from placement. Tombstones fence restore before any bytes are removed.
 * Cleanup retries unfinished tombstones; worker death never requires manual row deletion.
 */
export const sweepSpamRetention = async (deps: {
  prisma: PrismaClient; files: FileService;
  transport: { deleteInboundObject(key: string): Promise<void> },
}, limit = 50): Promise<number> => {
  const rows = await deps.prisma.$transaction(async (tx) => {
    const due = await tx.$queryRaw<{ id: string }[]>(Prisma.sql`
      SELECT id FROM email_messages WHERE folder IN ('spam', 'quarantine')
        AND (deleted_at IS NOT NULL OR spam_expires_at <= now())
      ORDER BY spam_expires_at, id LIMIT ${Math.min(limit, 200)} FOR UPDATE SKIP LOCKED
    `)
    const ids = due.map((row) => row.id)
    await tx.emailMessage.updateMany({ where: { id: { in: ids }, folder: { in: HELD }, deletedAt: null },
      data: { deletedAt: new Date(), processingVersion: { increment: 1 } } })
    await tx.emailMessageProcessing.deleteMany({ where: { messageId: { in: ids } } })
    return tx.emailMessage.findMany({ where: { id: { in: ids }, folder: { in: HELD }, deletedAt: { not: null } },
      include: { mailbox: true } })
  })
  let deleted = 0
  for (const message of rows) {
    try {
      await deps.files.purgeEmailMessageFiles(message.id, message.organizationId, {
        actorId: message.mailbox.agentId, actorType: 'service', agentId: message.mailbox.agentId,
        organizationId: message.organizationId, systemComponent: 'agent-email.spam-retention',
      })
      if (message.s3ObjectKey) {
        const shared = await deps.prisma.emailMessage.count({ where: {
          s3ObjectKey: message.s3ObjectKey, id: { not: message.id }, deletedAt: null,
        } })
        if (shared === 0) await deps.transport.deleteInboundObject(message.s3ObjectKey)
      }
      // Restrict to the tombstone that won the original claim.
      const removed = await deps.prisma.emailMessage.deleteMany({
        where: { id: message.id, folder: { in: HELD }, deletedAt: { not: null } },
      })
      deleted += removed.count
    } catch {
      // Retry on the next bounded sweep; never emit bodies, sender addresses or credentials.
      console.warn('[agent-email.spam-retention] cleanup pending', { messageId: message.id })
    }
  }
  return deleted
}
