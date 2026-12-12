import { Prisma, type PrismaClient } from '@prisma/client'
import type { FileService, LedgerAttribution } from '@nessie/runtime'
import { FOLDER_SYNC_RETENTION_DAYS } from '@nessie/schemas'

const retentionMs = FOLDER_SYNC_RETENTION_DAYS.archivedBytes * 86_400_000
type Cleanup = { pageId: string; operationId: string; organizationId: string; attribution: LedgerAttribution }

/** Follow the exact archive operation even after its journal entry expires. */
export const queueArchiveFileCleanup = async (
  tx: Prisma.TransactionClient, pageIds: readonly string[], operationId: string,
  attribution: LedgerAttribution, folderSync: boolean, archivedAt: Date,
): Promise<void> => {
  if (!pageIds.length) return
  const due = new Date(archivedAt.getTime() + (folderSync ? retentionMs : 0))
  const status = folderSync ? 'folder_sync' : 'direct'
  await tx.$executeRaw(Prisma.sql`
    INSERT INTO operation_receipts (scope_kind, scope_id, operation_key, organization_id, status, expires_at, payload, created_at, updated_at)
    SELECT 'knowledge_archive_file_cleanup', id::text, ${operationId}, ${attribution.organizationId}::uuid,
      ${status}, ${due}, ${JSON.stringify(attribution)}::jsonb, now(), now()
    FROM unnest(${pageIds}::uuid[]) AS pages(id)
    ON CONFLICT (scope_kind, scope_id, operation_key) DO NOTHING
  `)
}

/** A restore or re-archive invalidates this operation. File deletion stays idempotent across retries. */
export const purgeArchiveFileCleanups = async (
  prisma: PrismaClient, files: Pick<FileService, 'purgeKnowledgePageFiles'>,
  options: { folderSync: boolean; now?: Date; operationId?: string },
): Promise<number> => {
  const now = options.now ?? new Date()
  const status = options.folderSync ? 'folder_sync' : 'direct'
  const rows = await prisma.$queryRaw<Cleanup[]>(Prisma.sql`
    SELECT scope_id AS "pageId", operation_key AS "operationId", organization_id::text AS "organizationId", payload AS attribution
    FROM operation_receipts
    WHERE scope_kind = 'knowledge_archive_file_cleanup' AND status = ${status} AND expires_at <= ${now}
      ${options.operationId ? Prisma.sql`AND operation_key = ${options.operationId}` : Prisma.empty}
    ORDER BY expires_at, scope_id ${options.operationId ? Prisma.empty : Prisma.sql`LIMIT 100`}
  `)
  let completed = 0
  for (const row of rows) {
    const key = Prisma.sql`scope_kind = 'knowledge_archive_file_cleanup' AND scope_id = ${row.pageId} AND operation_key = ${row.operationId}`
    try {
      const page = await prisma.knowledgePage.findFirst({ where: { id: row.pageId, organizationId: row.organizationId,
        archiveOperationId: row.operationId, status: 'archived' }, select: { archivedAt: true } })
      const before = options.folderSync ? new Date(now.getTime() - retentionMs) : undefined
      if (page?.archivedAt) {
        if (before && page.archivedAt >= before) {
          const due = new Date(page.archivedAt.getTime() + retentionMs + 1)
          await prisma.$executeRaw(Prisma.sql`UPDATE operation_receipts SET expires_at = ${due}, updated_at = now() WHERE ${key}`)
          continue
        }
        // Each file takes the page lock and validates this operation inside its own
        // delete transaction. A slow page cannot outlive a separate sweep lock.
        await files.purgeKnowledgePageFiles(row.pageId, row.organizationId, row.attribution,
          { operationId: row.operationId, before })
      }
      const removed = await prisma.$executeRaw(Prisma.sql`DELETE FROM operation_receipts WHERE ${key}`)
      if (removed && page?.archivedAt) completed++
    } catch {
      await prisma.$executeRaw(Prisma.sql`UPDATE operation_receipts SET expires_at = now() + interval '1 minute', updated_at = now()
        WHERE ${key}`)
      console.warn('[knowledge] archived file cleanup will retry', { pageId: row.pageId })
    }
  }
  return completed
}
