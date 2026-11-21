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
  await tx.$executeRaw(Prisma.sql`
    INSERT INTO knowledge_archive_file_cleanups (page_id, operation_id, organization_id, attribution, folder_sync, due_at)
    SELECT id, ${operationId}::uuid, ${attribution.organizationId}::uuid,
      ${JSON.stringify(attribution)}::jsonb, ${folderSync}, ${due}
    FROM unnest(${pageIds}::uuid[]) AS pages(id)
    ON CONFLICT DO NOTHING
  `)
}

/** A restore or re-archive invalidates this operation. File deletion stays idempotent across retries. */
export const purgeArchiveFileCleanups = async (
  prisma: PrismaClient, files: Pick<FileService, 'purgeKnowledgePageFiles'>,
  options: { folderSync: boolean; now?: Date; operationId?: string },
): Promise<number> => {
  const now = options.now ?? new Date()
  const rows = await prisma.$queryRaw<Cleanup[]>(Prisma.sql`
    SELECT page_id AS "pageId", operation_id AS "operationId", organization_id AS "organizationId", attribution
    FROM knowledge_archive_file_cleanups WHERE folder_sync = ${options.folderSync} AND due_at <= ${now}
      ${options.operationId ? Prisma.sql`AND operation_id = ${options.operationId}::uuid` : Prisma.empty}
    ORDER BY due_at, page_id ${options.operationId ? Prisma.empty : Prisma.sql`LIMIT 100`}
  `)
  let completed = 0
  for (const row of rows) {
    const key = Prisma.sql`page_id = ${row.pageId}::uuid AND operation_id = ${row.operationId}::uuid`
    try {
      const page = await prisma.knowledgePage.findFirst({ where: { id: row.pageId, organizationId: row.organizationId,
        archiveOperationId: row.operationId, status: 'archived' }, select: { archivedAt: true } })
      const before = options.folderSync ? new Date(now.getTime() - retentionMs) : undefined
      if (page?.archivedAt) {
        if (before && page.archivedAt >= before) {
          const due = new Date(page.archivedAt.getTime() + retentionMs + 1)
          await prisma.$executeRaw(Prisma.sql`UPDATE knowledge_archive_file_cleanups SET due_at = ${due} WHERE ${key}`)
          continue
        }
        // Each file takes the page lock and validates this operation inside its own
        // delete transaction. A slow page cannot outlive a separate sweep lock.
        await files.purgeKnowledgePageFiles(row.pageId, row.organizationId, row.attribution,
          { operationId: row.operationId, before })
      }
      const removed = await prisma.$executeRaw(Prisma.sql`DELETE FROM knowledge_archive_file_cleanups WHERE ${key}`)
      if (removed && page?.archivedAt) completed++
    } catch {
      await prisma.$executeRaw(Prisma.sql`UPDATE knowledge_archive_file_cleanups SET due_at = now() + interval '1 minute'
        WHERE ${key}`)
      console.warn('[knowledge] archived file cleanup will retry', { pageId: row.pageId })
    }
  }
  return completed
}
