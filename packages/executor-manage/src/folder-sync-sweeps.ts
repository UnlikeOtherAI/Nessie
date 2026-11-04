import { Prisma, type PrismaClient } from '@prisma/client'
import { withSweepLock, type SweepLockPool } from '@nessie/db'
import { knowledgeChangeRetentionCutoff, lockNativePage, pruneKnowledgeChanges } from '@nessie/knowledge'
import type { FileService } from '@nessie/runtime'
import { FOLDER_SYNC_RETENTION_DAYS } from '@nessie/schemas'

/**
 * The folder-sync retention sweeps, one replica per tick under
 * `withSweepLock` (horizontal-scaling invariant 2):
 *
 * - abandoned upload sessions free their parts and go; a session claimed for
 *   expiry has its parts list emptied first (`FOR UPDATE SKIP LOCKED`), so a
 *   complete that leased it is never cut short and one that comes later finds
 *   nothing to assemble;
 * - completed sessions are kept 7 days for a retried complete, then go;
 * - operation receipts are kept 7 days;
 * - the bytes of pages a folder sync archived are purged 30 days after the
 *   archive, under `lockNativePage`, once the page is re-read as still
 *   archived by that same operation and old enough;
 * - the change journal is pruned to its retention, after the purge. That
 *   retention is the bytes' 30 days plus a day's margin
 *   (`FOLDER_SYNC_RETENTION_DAYS`), so an archive row the purge needs is never
 *   pruned in a tick that skipped its page because the page's `archivedAt`
 *   landed a moment after the row's `createdAt`.
 */

export const FOLDER_SYNC_SWEEP_LOCK = 'executor-folder-sync-retention'
export const FOLDER_SYNC_KEEP_MS = 7 * 24 * 60 * 60 * 1000
const DAY_MS = 24 * 60 * 60 * 1000
const BATCH = 100

type Files = Pick<FileService, 'abortMultipartStore' | 'purgeKnowledgePageFiles'>

/** Abandoned sessions: parts freed, rows deleted. Completed ones go after 7 days. */
export const pruneFolderSyncUploads = async (
  prisma: PrismaClient,
  files: Files,
  now = new Date(),
): Promise<{ abandoned: number; completed: number }> => {
  let abandoned = 0
  for (;;) {
    const claimed = await prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<Array<{ id: string; organizationId: string; storageKey: string | null; partCount: number }>>`
        SELECT id::text AS id, organization_id::text AS "organizationId", storage_key AS "storageKey",
          part_count AS "partCount"
        FROM executor_folder_sync_uploads
        WHERE completed_at IS NULL AND expires_at < ${now}
        ORDER BY expires_at LIMIT ${BATCH}
        FOR UPDATE SKIP LOCKED`
      if (rows.length > 0) {
        await tx.$executeRaw`UPDATE executor_folder_sync_uploads SET parts_received = ARRAY[]::integer[], updated_at = now()
          WHERE id IN (${Prisma.join(rows.map((row) => Prisma.sql`${row.id}::uuid`))})`
      }
      return rows
    })
    for (const row of claimed) {
      if (row.storageKey) {
        await files.abortMultipartStore({
          organizationId: row.organizationId, uploadKey: row.storageKey, partCount: row.partCount,
        })
      }
    }
    if (claimed.length > 0) {
      const deleted = await prisma.executorFolderSyncUpload.deleteMany({
        where: { id: { in: claimed.map((row) => row.id) }, completedAt: null, expiresAt: { lt: now } },
      })
      abandoned += deleted.count
    }
    if (claimed.length < BATCH) break
  }
  const completed = await prisma.executorFolderSyncUpload.deleteMany({
    where: { completedAt: { lt: new Date(now.getTime() - FOLDER_SYNC_KEEP_MS) } },
  })
  return { abandoned, completed: completed.count }
}

export const pruneFolderSyncReceipts = async (prisma: PrismaClient, now = new Date()): Promise<number> =>
  (await prisma.executorFolderSyncOperation.deleteMany({
    where: { createdAt: { lt: new Date(now.getTime() - FOLDER_SYNC_KEEP_MS) } },
  })).count

/**
 * Pages archived before this have their bytes purged. Always at least
 * `FOLDER_SYNC_JOURNAL_RETENTION_MARGIN_DAYS` later than
 * `knowledgeChangeRetentionCutoff`: the journal row the purge reads outlives
 * the window it waits for.
 */
export const folderSyncArchivedBytesCutoff = (now: Date): Date =>
  new Date(now.getTime() - FOLDER_SYNC_RETENTION_DAYS.archivedBytes * DAY_MS)

/**
 * Purges the stored files of pages a folder sync archived at least 30 days
 * ago. The archive is the sync's when its journal row (naming the root of the
 * operation) carries an `actorExecutorId`; every page that operation archived
 * goes with it. A page restored, or archived again by another operation,
 * since is left alone.
 */
export const purgeArchivedFolderSyncBytes = async (
  prisma: PrismaClient,
  files: Files,
  now = new Date(),
): Promise<number> => {
  const cutoff = folderSyncArchivedBytesCutoff(now)
  const roots = await prisma.knowledgeChangeJournal.findMany({
    where: { kind: 'page_archived', actorExecutorId: { not: null }, createdAt: { lt: cutoff } },
    select: { organizationId: true, pageId: true },
    orderBy: { seq: 'asc' },
  })
  let purged = 0
  for (const root of roots) {
    if (!root.pageId) continue
    const operation = await prisma.knowledgePage.findFirst({
      where: { id: root.pageId, organizationId: root.organizationId, status: 'archived', archivedAt: { lt: cutoff } },
      select: { archiveOperationId: true },
    })
    if (!operation?.archiveOperationId) continue
    const pages = await prisma.knowledgePage.findMany({
      where: {
        organizationId: root.organizationId, archiveOperationId: operation.archiveOperationId,
        status: 'archived', archivedAt: { lt: cutoff },
        OR: [{ versions: { some: { attachmentId: { not: null } } } }],
      },
      select: { id: true },
    })
    for (const page of pages) {
      // Under the page's lock and re-read: a restore waits, and a page that was
      // restored (or archived anew) since the plan keeps its bytes.
      await prisma.$transaction(async (tx) => {
        await lockNativePage(tx, root.organizationId, page.id, 'update')
        const still = await tx.knowledgePage.findFirst({
          where: {
            id: page.id, status: 'archived', archivedAt: { lt: cutoff },
            archiveOperationId: operation.archiveOperationId,
          },
          select: { id: true },
        })
        if (!still) return
        await files.purgeKnowledgePageFiles(page.id, root.organizationId, {
          organizationId: root.organizationId, actorId: 'system', actorType: 'system',
          systemComponent: 'executor.folder_sync.retention',
        })
        purged += 1
      }, { timeout: 120_000 })
    }
  }
  return purged
}

export type FolderSyncSweepResult =
  | { ran: true; abandoned: number; completed: number; receipts: number; purged: number; journal: number }
  | { ran: false }

/** One tick of every folder-sync retention sweep, on one replica. */
export const runFolderSyncSweeps = async (
  deps: { prisma: PrismaClient; pool: SweepLockPool; files: Files },
  now = new Date(),
): Promise<FolderSyncSweepResult> => {
  const outcome = await withSweepLock(deps.pool, FOLDER_SYNC_SWEEP_LOCK, async () => {
    const uploads = await pruneFolderSyncUploads(deps.prisma, deps.files, now)
    const receipts = await pruneFolderSyncReceipts(deps.prisma, now)
    const purged = await purgeArchivedFolderSyncBytes(deps.prisma, deps.files, now)
    const journal = await pruneKnowledgeChanges(deps.prisma, knowledgeChangeRetentionCutoff(now))
    return { ...uploads, receipts, purged, journal: journal.deleted }
  })
  return outcome.ran ? { ran: true, ...outcome.result } : { ran: false }
}
