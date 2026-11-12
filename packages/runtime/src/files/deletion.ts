import { randomUUID } from 'node:crypto'
import { Prisma, type Attachment, type PrismaClient } from '@prisma/client'
import { lockAttachmentOwnershipInTransaction } from '@nessie/db'
import { recordStorageStored, type LedgerAttribution, type StorageUsageScope } from '../ledger.js'
import type { Storage } from '../storage/index.js'
import { ReferencedAttachmentError, type FileScope } from './file-service-contract.js'

export type FileDeletionOps = {
  retireUnreferencedFileInTransaction(
    tx: Prisma.TransactionClient, id: string, organizationId: string, attribution: LedgerAttribution,
  ): Promise<boolean>
  scheduleKnowledgePageFileCleanup(
    tx: Prisma.TransactionClient, pageIds: readonly string[], organizationId: string, attribution: LedgerAttribution,
  ): Promise<void>
  retryFileDeletions(limit?: number): Promise<void>
}

/** Attachment keys are exclusively owned and never reused, unlike public generations. */
export const createFileDeletionOps = (deps: {
  prisma: PrismaClient; storage: Storage
  deriveScope: (attachment: Attachment, override?: FileScope) => Promise<StorageUsageScope>
}) => {
  const { prisma, storage, deriveScope } = deps
  const retire = async (tx: Prisma.TransactionClient, id: string, organizationId: string,
    attribution: LedgerAttribution, scope?: FileScope, onlyUnreferenced = false): Promise<boolean> => {
    await lockAttachmentOwnershipInTransaction(tx, organizationId, [id])
    const attachment = await tx.attachment.findFirst({ where: { id, organizationId } })
    if (!attachment) return (await tx.attachmentDeletionReceipt.count({
      where: { attachmentId: id, organizationId },
    })) > 0
    // A committed archive can retire bytes; a live version must never lose
    // them, even when a caller accidentally requests an unconditional delete.
    const referenced = await tx.knowledgePageVersion.count({ where: { attachmentId: id,
      ...(onlyUnreferenced ? {} : { page: { deletedAt: null, status: { not: 'archived' } } }) } })
    if (referenced) throw new ReferencedAttachmentError()
    // Store/move-in owns the accounting bucket; visibility fields can differ from the upload's selected team.
    const accounted = await tx.storageUsageEvent.findFirst({ where: { organizationId, attachmentId: id,
      operation: { in: ['store', 'move.in'] } }, orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }],
    select: { organizationId: true, projectId: true, teamId: true, spaceId: true, uploaderId: true } })
    const usageScope = accounted ?? await deriveScope(attachment, scope)
    await tx.attachmentDeletionReceipt.create({ data: {
      attachmentId: id, organizationId, storageKey: attachment.storageKey, thumbnailKey: attachment.thumbnailKey,
      sizeBytes: attachment.sizeBytes, thumbnailSizeBytes: attachment.thumbnailSizeBytes ?? 0n,
      scope: usageScope as Prisma.InputJsonValue,
      // Attribution is accounting, never a persisted authentication carrier.
      attribution: { organizationId, actorId: attribution.actorId, actorType: attribution.actorType ?? null,
        requestId: attribution.requestId ?? null, correlationId: attribution.correlationId ?? null },
    } })
    await tx.attachment.delete({ where: { id } })
    return true
  }

  const clean = async (attachmentId: string): Promise<void> => {
    const leaseToken = randomUUID()
    const claimed = await prisma.attachmentDeletionReceipt.updateMany({ where: {
      attachmentId, completedAt: null, nextAttemptAt: { lte: new Date() },
      OR: [{ leaseUntil: null }, { leaseUntil: { lt: new Date() } }],
    }, data: { leaseToken, leaseUntil: new Date(Date.now() + 60_000), attempts: { increment: 1 } } })
    if (!claimed.count) return
    const receipt = await prisma.attachmentDeletionReceipt.findUniqueOrThrow({ where: { attachmentId } })
    try {
      await storage.delete(receipt.storageKey)
      if (receipt.thumbnailKey) await storage.delete(receipt.thumbnailKey)
      await prisma.$transaction(async tx => {
        // Fenced completion: a timed-out worker cannot settle a newer lease.
        const settled = await tx.attachmentDeletionReceipt.updateMany({ where: {
          attachmentId, leaseToken, completedAt: null,
        }, data: { completedAt: new Date(), leaseToken: null, leaseUntil: null } })
        if (!settled.count) return
        const scope = receipt.scope as StorageUsageScope
        const attribution = receipt.attribution as LedgerAttribution
        if (!await tx.organization.count({ where: { id: receipt.organizationId } })) return
        await recordStorageStored(tx, { attribution, scope, deltaBytes: -receipt.sizeBytes,
          operation: 'delete', attachmentId })
        if (receipt.thumbnailKey && receipt.thumbnailSizeBytes > 0n) await recordStorageStored(tx, {
          attribution, scope, deltaBytes: -receipt.thumbnailSizeBytes, operation: 'delete.thumbnail', attachmentId,
        })
      })
    } catch (error) {
      await prisma.attachmentDeletionReceipt.updateMany({ where: { attachmentId, leaseToken, completedAt: null },
        data: { leaseToken: null, leaseUntil: null,
          nextAttemptAt: new Date(Date.now() + Math.min(300_000, 1_000 * 2 ** Math.min(receipt.attempts, 8))) } })
      throw error
    }
  }

  const scheduleKnowledgePageFileCleanup: FileDeletionOps['scheduleKnowledgePageFileCleanup'] = async (
    tx, pageIds, organizationId, attribution,
  ) => {
    if (pageIds.length === 0) return
    const pages = await tx.knowledgePage.findMany({ where: { id: { in: [...pageIds] }, organizationId },
      select: { id: true, projectId: true, teamId: true, spaceId: true, status: true, deletedAt: true } })
    if (pages.some(page => page.status !== 'archived' && !page.deletedAt)) throw new ReferencedAttachmentError()
    const versions = await tx.knowledgePageVersion.findMany({ where: { pageId: { in: pages.map(page => page.id) } },
      select: { pageId: true, attachmentId: true } })
    const attachments = await tx.attachment.findMany({ where: { organizationId, OR: [
      { knowledgePageId: { in: pages.map(page => page.id) } },
      { id: { in: versions.flatMap(version => version.attachmentId ? [version.attachmentId] : []) } },
    ] }, orderBy: { id: 'asc' } })
    for (const attachment of attachments) {
      const ownerId = attachment.knowledgePageId ?? versions.find(v => v.attachmentId === attachment.id)?.pageId
      const page = pages.find(row => row.id === ownerId)
      await retire(tx, attachment.id, organizationId, attribution, page)
    }
  }

  return {
    scheduleKnowledgePageFileCleanup,
    retireUnreferencedFileInTransaction: (tx: Prisma.TransactionClient, id: string, organizationId: string,
      attribution: LedgerAttribution) => retire(tx, id, organizationId, attribution, undefined, true),
    retryFileDeletions: async (limit = 25): Promise<void> => {
      const pending = await prisma.attachmentDeletionReceipt.findMany({ where: { completedAt: null,
        nextAttemptAt: { lte: new Date() }, OR: [{ leaseUntil: null }, { leaseUntil: { lt: new Date() } }] },
      orderBy: { nextAttemptAt: 'asc' }, take: Math.min(Math.max(limit, 1), 100), select: { attachmentId: true } })
      for (const row of pending) {
        try { await clean(row.attachmentId) } catch { /* The durable receipt retains the bounded retry. */ }
      }
    },
    delete: async (id: string, organizationId: string, attribution: LedgerAttribution,
      scope?: FileScope, options?: { onlyUnreferenced: boolean }): Promise<boolean> => {
      const retired = await prisma.$transaction(tx => retire(tx, id, organizationId, attribution,
        scope, options?.onlyUnreferenced))
      if (retired) await clean(id)
      return retired
    },
    purgeKnowledgePageFiles: async (pageId: string, organizationId: string, attribution: LedgerAttribution) => {
      await prisma.$transaction(tx => scheduleKnowledgePageFileCleanup(tx, [pageId], organizationId, attribution))
      // The maintenance sweep also resumes these receipts after a restart.
      await prisma.attachmentDeletionReceipt.findMany({ where: { organizationId, completedAt: null },
        select: { attachmentId: true }, take: 100 }).then(async rows => {
        for (const row of rows) await clean(row.attachmentId)
      })
    },
  }
}
