import { randomUUID } from 'node:crypto'

import { Prisma, type PrismaClient } from '@prisma/client'

import { queueArchiveFileCleanup } from './archive-file-cleanup.js'
import { coreDocumentFilename } from './agent-core-contract.js'
import { recordKnowledgeChange, SYSTEM_KNOWLEDGE_CHANGE_ACTOR, type KnowledgeChangeActor } from './change-journal.js'
import { KnowledgeConflictError } from './errors.js'
import { fetchPage } from './native-page-read.js'
import { lockKnowledgeTreeMoves } from './native-tree-lock.js'
import { collectTransferSubtree } from './transfer/collect.js'
import { KnowledgePageRevisionConflictError, type ArchivePageOptions } from './types.js'

/**
 * Archiving a page with everything under it, and restoring exactly what one
 * archive took.
 *
 * One `archivePage` call is one archive operation: it stamps one operation id
 * and `archivedAt` on every page it archives, so `restoreArchivedPage` brings
 * back those pages and no others — a child archived on its own before the
 * folder stays archived. Both writers move the revision of every page they
 * touch: the revision is the page's single guard for content, placement and
 * lifecycle, so an edit planned before a delete cannot land after a restore.
 *
 * Lock order, matching `movePage` (page, then tree): the subtree's page rows in
 * id order, then the space's tree lock (which stops a move into the subtree),
 * then the journal lock last.
 */

type Client = PrismaClient | Prisma.TransactionClient

type LockedPage = {
  id: string
  spaceId: string
  parentPageId: string | null
  title: string
  revision: number
  status: string
  archiveOperationId: string | null
}

const uuidArray = (ids: readonly string[]) => Prisma.sql`${ids}::uuid[]`

/** Lock pages in id order (so two archives never wait on each other) and read them. */
const lockPages = async (
  tx: Prisma.TransactionClient,
  organizationId: string,
  where: Prisma.Sql,
): Promise<LockedPage[]> => tx.$queryRaw<LockedPage[]>(Prisma.sql`
  SELECT id::text AS id, space_id::text AS "spaceId", parent_page_id::text AS "parentPageId", title, revision,
         status::text AS status, archive_operation_id::text AS "archiveOperationId"
  FROM knowledge_pages
  WHERE organization_id = ${organizationId}::uuid AND deleted_at IS NULL AND ${where}
  ORDER BY id
  FOR NO KEY UPDATE`)

/**
 * The page and every live page under it — what one Delete archives and whose
 * stored files it purges. Required agent instructions are top-level by
 * contract, so one found inside the subtree is refused like the page itself.
 */
export const archivablePageIds = async (
  client: Client,
  organizationId: string,
  pageId: string,
): Promise<string[]> => {
  const subtree = await collectTransferSubtree(
    client as Prisma.TransactionClient, { organizationId, pageIds: [pageId] },
  )
  const pageIds = subtree.length > 0 ? subtree.map((node) => node.id) : [pageId]
  const core = await client.agentCoreDocument.findFirst({
    where: { pageId: { in: pageIds } }, select: { role: true },
  })
  if (core) {
    throw new KnowledgeConflictError(
      `Required agent instructions cannot be archived; edit ${coreDocumentFilename(core.role)} instead`,
    )
  }
  return pageIds
}

export const archivePage = async (
  prisma: PrismaClient,
  organizationId: string,
  pageId: string,
  options: ArchivePageOptions = {},
) => {
  const core = await prisma.agentCoreDocument.findUnique({ where: { pageId }, select: { role: true } })
  if (core) {
    throw new KnowledgeConflictError(
      `Required agent instructions cannot be archived; edit ${coreDocumentFilename(core.role)} instead`,
    )
  }
  // A folder takes everything inside it along: archiving the folder row alone
  // left its documents live under a parent nobody could open — still found by
  // search, Latest and the agents' tools, and still holding storage.
  const planned = await archivablePageIds(prisma, organizationId, pageId)
  const result = await prisma.$transaction((tx) => archiveLockedSubtree(tx, organizationId, pageId, planned, options))
  if (options.purgeFiles !== false && options.purgePageFiles && result) {
    for (const id of result.archivedPageIds) await options.purgePageFiles(id)
  }
  return fetchPage(prisma, organizationId, pageId)
}

/** The live descendants an archive found under its root differ from what its caller planned on. */
export class KnowledgeArchiveSubtreeChangedError extends Error {
  constructor(readonly liveDescendants: number) {
    super('The folder changed since this delete was planned')
    this.name = 'KnowledgeArchiveSubtreeChangedError'
  }
}

export type ArchivePageInTransactionOptions = Omit<ArchivePageOptions, 'purgeFiles' | 'purgePageFiles'> & {
  /**
   * The live descendants the caller planned on. Counted again under the tree
   * lock; a difference throws `KnowledgeArchiveSubtreeChangedError` and the
   * transaction archives nothing.
   */
  expectedDescendantCount?: number
  /**
   * Called under the tree lock with the live pages this archive would take,
   * the root among them; throwing refuses the archive. Folder sync passes its
   * mirror's view, so an archive never takes a page the computer never showed.
   */
  admitLivePages?: (pageIds: readonly string[]) => Promise<void>
}

/**
 * `archivePage` inside a caller's transaction, without purging any bytes — a
 * folder-sync delete keeps its files for the retention window and commits with
 * its operation receipt. The caller takes no tree lock before it (the pages
 * are locked first, then the tree, as here) and no lock after it. Null when
 * the page is gone or already archived.
 */
export const archivePageInTransaction = async (
  tx: Prisma.TransactionClient,
  organizationId: string,
  pageId: string,
  options: ArchivePageInTransactionOptions = {},
): Promise<{ archivedPageIds: string[]; operationId: string } | null> => {
  const core = await tx.agentCoreDocument.findUnique({ where: { pageId }, select: { role: true } })
  if (core) {
    throw new KnowledgeConflictError(
      `Required agent instructions cannot be archived; edit ${coreDocumentFilename(core.role)} instead`,
    )
  }
  const planned = await archivablePageIds(tx, organizationId, pageId)
  return archiveLockedSubtree(tx, organizationId, pageId, planned, options)
}

const archiveLockedSubtree = async (
  tx: Prisma.TransactionClient,
  organizationId: string,
  pageId: string,
  planned: readonly string[],
  options: ArchivePageInTransactionOptions,
): Promise<{ archivedPageIds: string[]; operationId: string } | null> => {
  const operationId = options.operationId ?? randomUUID()
  const locked = await lockPages(tx, organizationId, Prisma.sql`id = ANY(${uuidArray(planned)})`)
  const root = locked.find((page) => page.id === pageId)
  if (!root) return null
  if (options.expectedRevision !== undefined && root.revision !== options.expectedRevision) {
    throw new KnowledgePageRevisionConflictError(root.revision)
  }
  await lockKnowledgeTreeMoves(tx, root.spaceId)
  // Read again under the tree lock: a page moved in since the plan goes too.
  const pageIds = await archivablePageIds(tx, organizationId, pageId)
  if (options.expectedDescendantCount !== undefined || options.admitLivePages) {
    // Live pages only: a child archived earlier is in the subtree walk but in
    // no caller's plan, and this archive leaves it as it is.
    const live = (await tx.knowledgePage.findMany({
      where: { id: { in: pageIds }, organizationId, deletedAt: null, status: { not: 'archived' } },
      select: { id: true },
    })).map((row) => row.id)
    // A child moved in while locks were being acquired has not been locked.
    // Retry rather than checking its revision and then racing its next edit.
    const lockedIds = new Set(locked.map((page) => page.id))
    if (options.admitLivePages && live.some((id) => !lockedIds.has(id))) {
      throw new KnowledgeArchiveSubtreeChangedError(live.length - 1)
    }
    await options.admitLivePages?.(live)
    const descendants = live.filter((id) => id !== pageId).length
    if (options.expectedDescendantCount !== undefined && descendants !== options.expectedDescendantCount) {
      throw new KnowledgeArchiveSubtreeChangedError(descendants)
    }
  }
  const archivedAt = new Date()
  const archivedRows = await tx.$queryRaw<{ id: string }[]>(Prisma.sql`
    UPDATE knowledge_pages SET status = 'archived', revision = revision + 1,
      archived_at = ${archivedAt}, updated_at = now(), archive_operation_id = ${operationId}::uuid
    WHERE organization_id = ${organizationId}::uuid AND id = ANY(${uuidArray(pageIds)})
      AND deleted_at IS NULL AND status <> 'archived' RETURNING id`)
  const archived = new Set(archivedRows.map(row => row.id))
  if (archived.size === 0) return null
  const folderSync = Boolean(options.actor?.executorId)
  const attribution = options.cleanupAttribution ?? (folderSync ? {
    organizationId, actorId: 'system', actorType: 'system' as const, systemComponent: 'executor.folder_sync.retention',
  } : null)
  if (attribution) await queueArchiveFileCleanup(tx, [...archived], operationId, attribution, folderSync, archivedAt)
  // One row naming the subtree's root; its descendants went with it.
  await recordKnowledgeChange(tx, {
    organizationId, spaceId: root.spaceId, kind: 'page_archived', pageId,
    revision: root.revision + 1, parentPageId: root.parentPageId, title: root.title,
    actor: options.actor ?? SYSTEM_KNOWLEDGE_CHANGE_ACTOR,
  })
  // What this archive took: a child archived earlier keeps its own operation
  // and is not this archive's to report.
  return { archivedPageIds: pageIds.filter((id) => archived.has(id)), operationId }
}

export type RestoreArchivedPageOptions = {
  /** The archive operation to undo; a page archived by another one is left alone. */
  operationId: string
  actor?: KnowledgeChangeActor
}

/**
 * Restore the pages one archive operation took, `pageId` among them. A page
 * comes back `published` when it is a folder or spreadsheet, or when its
 * newest version is the published one; otherwise `draft`. Restoring an
 * operation that did not archive `pageId` (or that was already restored)
 * changes nothing and journals nothing.
 */
export const restoreArchivedPage = async (
  prisma: PrismaClient,
  organizationId: string,
  pageId: string,
  options: RestoreArchivedPageOptions,
) => {
  await prisma.$transaction(async (tx) => {
    const [page] = await lockPages(tx, organizationId, Prisma.sql`id = ${pageId}::uuid`)
    if (!page || page.status !== 'archived' || page.archiveOperationId !== options.operationId) return
    const locked = await lockPages(tx, organizationId, Prisma.sql`
      archive_operation_id = ${options.operationId}::uuid AND status = 'archived'`)
    await lockKnowledgeTreeMoves(tx, page.spaceId)
    const ids = new Set(locked.map((row) => row.id))
    // The operation's root: the one page whose parent it did not archive.
    const root = locked.find((row) => row.parentPageId === null || !ids.has(row.parentPageId)) ?? page
    await tx.$executeRaw(Prisma.sql`
      UPDATE knowledge_pages AS p
      SET status = CASE
            WHEN p.kind IN ('folder', 'spreadsheet') THEN 'published'::"KnowledgePageStatus"
            WHEN p.published_version_id IS NOT NULL AND p.published_version_id = (
              SELECT v.id FROM knowledge_page_versions v
              WHERE v.page_id = p.id ORDER BY v.version_number DESC, v.draft_revision DESC LIMIT 1
            ) THEN 'published'::"KnowledgePageStatus"
            ELSE 'draft'::"KnowledgePageStatus"
          END,
          revision = p.revision + 1,
          archived_at = NULL,
          archive_operation_id = NULL,
          updated_at = now()
      WHERE p.id = ANY(${uuidArray([...ids])})`)
    await recordKnowledgeChange(tx, {
      organizationId, spaceId: root.spaceId, kind: 'page_restored', pageId: root.id,
      revision: root.revision + 1, parentPageId: root.parentPageId, title: root.title,
      actor: options.actor ?? SYSTEM_KNOWLEDGE_CHANGE_ACTOR,
    })
  })
  return fetchPage(prisma, organizationId, pageId)
}
