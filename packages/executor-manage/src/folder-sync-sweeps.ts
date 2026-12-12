import { Prisma, type PrismaClient } from '@prisma/client'
import { OPERATION_RECEIPT_SCOPE, withSweepLock, type SweepLockPool } from '@nessie/db'
import { knowledgeChangeRetentionCutoff, purgeArchiveFileCleanups, pruneKnowledgeChanges } from '@nessie/knowledge'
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
 *   archive, from its durable cleanup record, while the page is locked;
 * - before pruning the journal, recover old writers' archive records while
 *   their exact root revision still proves which operation archived the page.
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
      const rows = await tx.$queryRaw<Array<{
        scopeId: string
        operationKey: string
        organizationId: string
        storageKey: string | null
        partCount: number
      }>>`
        SELECT scope_id AS "scopeId", operation_key AS "operationKey", organization_id::text AS "organizationId",
          payload->>'storageKey' AS "storageKey", COALESCE((payload->>'partCount')::integer, 0) AS "partCount"
        FROM operation_receipts
        WHERE scope_kind = ${OPERATION_RECEIPT_SCOPE.EXECUTOR_FOLDER_SYNC_UPLOAD}
          AND status = 'active'
          AND expires_at < ${now}
        ORDER BY expires_at LIMIT ${BATCH}
        FOR UPDATE SKIP LOCKED`
      if (rows.length > 0) {
        const pairs = rows.map((row) => Prisma.sql`(${row.scopeId}, ${row.operationKey})`)
        await tx.$executeRaw`
          UPDATE operation_receipts
          SET payload = jsonb_set(payload, '{partsReceived}', '[]'::jsonb), updated_at = now()
          WHERE scope_kind = ${OPERATION_RECEIPT_SCOPE.EXECUTOR_FOLDER_SYNC_UPLOAD}
            AND (scope_id, operation_key) IN (${Prisma.join(pairs)})`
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
      const pairs = claimed.map((row) => Prisma.sql`(${row.scopeId}, ${row.operationKey})`)
      const deleted = await prisma.$executeRaw`
        DELETE FROM operation_receipts
        WHERE scope_kind = ${OPERATION_RECEIPT_SCOPE.EXECUTOR_FOLDER_SYNC_UPLOAD}
          AND status = 'active'
          AND expires_at < ${now}
          AND (scope_id, operation_key) IN (${Prisma.join(pairs)})`
      abandoned += Number(deleted)
    }
    if (claimed.length < BATCH) break
  }
  const completedCutoff = new Date(now.getTime() - FOLDER_SYNC_KEEP_MS)
  const completed = await prisma.$executeRaw`
    DELETE FROM operation_receipts
    WHERE scope_kind = ${OPERATION_RECEIPT_SCOPE.EXECUTOR_FOLDER_SYNC_UPLOAD}
      AND status = 'completed'
      AND COALESCE(NULLIF(payload->>'completedAt', '')::timestamptz, updated_at) < ${completedCutoff}`
  return { abandoned, completed: Number(completed) }
}

export const pruneFolderSyncReceipts = async (prisma: PrismaClient, now = new Date()): Promise<number> =>
  (await prisma.operationReceipt.deleteMany({
    where: {
      scopeKind: OPERATION_RECEIPT_SCOPE.EXECUTOR_FOLDER_SYNC,
      createdAt: { lt: new Date(now.getTime() - FOLDER_SYNC_KEEP_MS) },
    },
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
  // Old writers left only a journal entry. Recover its exact archive while
  // the root still has that entry's revision and the operation owns files.
  await prisma.$executeRaw(Prisma.sql`
    INSERT INTO operation_receipts (scope_kind, scope_id, operation_key, organization_id, status, expires_at, payload, created_at, updated_at)
    SELECT 'knowledge_archive_file_cleanup', p.id::text, p.archive_operation_id::text, p.organization_id,
      'folder_sync',
      p.archived_at + ${FOLDER_SYNC_RETENTION_DAYS.archivedBytes} * interval '1 day',
      jsonb_build_object('organizationId', p.organization_id, 'actorId', 'system', 'actorType', 'system',
        'systemComponent', 'executor.folder_sync.retention'),
      now(), now()
    FROM knowledge_change_journal j
    JOIN knowledge_pages root ON root.id = j.page_id AND root.organization_id = j.organization_id
      AND root.revision = j.revision AND root.status = 'archived'
    JOIN knowledge_pages p ON p.organization_id = root.organization_id
      AND p.archive_operation_id = root.archive_operation_id AND p.status = 'archived'
    WHERE j.kind = 'page_archived' AND j.actor_executor_id IS NOT NULL
      AND (EXISTS (SELECT 1 FROM attachments a WHERE a.knowledge_page_id = p.id AND a.organization_id = p.organization_id)
        OR EXISTS (SELECT 1 FROM knowledge_page_versions v JOIN attachments a ON a.id = v.attachment_id
          WHERE v.page_id = p.id AND a.organization_id = p.organization_id))
    ON CONFLICT (scope_kind, scope_id, operation_key) DO NOTHING
  `)
  return purgeArchiveFileCleanups(prisma, files, { folderSync: true, now })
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
