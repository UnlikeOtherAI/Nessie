import { documentSaveTime } from '../draft-history.js'
import { Prisma, type PrismaClient } from '@prisma/client'
import { KnowledgeConflictError } from '../errors.js'

import { copySpreadsheetHead } from '../spreadsheet/copy.js'
import type { TransferCopyAttachmentWork } from './copy-files.js'
export { applyTransferCopyAttachments } from './copy-files.js'
export type { TransferCopyAttachmentWork, TransferCopyFileOps, ApplyTransferCopyAttachmentsInput } from './copy-files.js'

import { indexVersionChunks } from '../native-version-writer.js'
import {
  knowledgeChangeAuthor, recordKnowledgeChanges, SYSTEM_KNOWLEDGE_CHANGE_ACTOR, type KnowledgeChangeInput,
} from '../change-journal.js'
import type { NativeKnowledgeProviderOptions } from '../native-version-writer.js'
import type { TransferSpaceScope, TransferSubtreeNode } from './collect.js'

/**
 * A cross-space copy, to the row and the byte.
 *
 * A copy is a **new document with a known origin**, not a second pointer at the
 * source. It carries the current version only, gets new ids, carries its basis
 * rows (provenance travels with content) and deliberately carries no shares, no
 * annotations, no backlinks, no source task binding and no agent core-document role —
 * the decided table is transfer.md §3.5.
 *
 * It writes **no chunks of its own from the source's**: the copy re-enters the
 * pipeline exactly as a new page would, and the embed job's copy-by-content-hash
 * step then reuses the source's vectors, so an indexed page is searchable again
 * within seconds without a provider call. Copying chunk rows would carry the
 * source's scope until something rewrote it, which is the failure this whole
 * design exists to prevent.
 *
 * Bytes are re-stored, never referenced — see `FileService.copy`. Because
 * object I/O cannot join a database transaction, the copy is two phases:
 * `planTransferCopy` writes every row inside the caller's transaction and
 * returns the attachment work, and `applyTransferCopyAttachments` runs that work
 * afterwards with a compensating rollback. There is no third option: a
 * `FileService.copy` inside the outer transaction would open a second
 * connection while this one holds both tree locks.
 */

// `metadata` travels with a copy except for the three keys that describe the
// source's place in the world rather than its content.
const DROPPED_METADATA_KEYS = new Set(['transfer', 'taskId', 'folder'])

export type TransferCopyPlan = {
  /** Source page id → the copy's id, in parent-before-child order. */
  idMap: Array<{ sourcePageId: string; pageId: string }>
  attachmentWork: TransferCopyAttachmentWork[]
}

export type PlanTransferCopyInput = {
  organizationId: string
  targetSpace: TransferSpaceScope
  nodes: readonly TransferSubtreeNode[]
  parentPageId: string | null
  taskId?: string
  startPosition: number
  actor: { actorId: string; actorType: 'user' | 'agent' }
  /** Names the source in the copied version's change comment. */
  sourceSpaceName: string
  /** Wired by the caller so a copied published document enqueues its embed job
   * inside this same transaction, exactly as an ordinary save does. */
  providerOptions?: NativeKnowledgeProviderOptions
  /** Committed parent mappings from earlier batches of this copy. */
  copiedPageIds?: ReadonlyMap<string, string>
}

type SourceVersionRow = {
  id: string
  body: string | null
  bodyRef: string | null
  attachmentId: string | null
  sourceContentHash: string | null
  trust: string
  origin: string
}

const copiedMetadata = (metadata: Prisma.JsonValue | null): Prisma.InputJsonValue | null => {
  if (metadata === null || typeof metadata !== 'object' || Array.isArray(metadata)) return null
  const kept = Object.fromEntries(
    Object.entries(metadata as Record<string, unknown>)
      .filter(([key]) => !DROPPED_METADATA_KEYS.has(key)),
  )
  return Object.keys(kept).length === 0 ? null : (kept as Prisma.InputJsonValue)
}

/** `publishedVersion ?? latestVersion` — the one version a copy carries. */
const currentVersion = async (
  tx: Prisma.TransactionClient,
  node: TransferSubtreeNode,
): Promise<SourceVersionRow | null> => {
  if (node.publishedVersionId) {
    const published = await tx.knowledgePageVersion.findUnique({
      where: { id: node.publishedVersionId },
      select: {
        id: true, body: true, bodyRef: true, attachmentId: true,
        sourceContentHash: true, trust: true, origin: true,
      },
    })
    if (published) return published as SourceVersionRow
  }
  const latest = await tx.knowledgePageVersion.findFirst({
    where: { pageId: node.id },
    orderBy: [{ versionNumber: 'desc' }, { draftRevision: 'desc' }],
    select: {
      id: true, body: true, bodyRef: true, attachmentId: true,
      sourceContentHash: true, trust: true, origin: true,
    },
  })
  return (latest as SourceVersionRow | null) ?? null
}

export const planTransferCopy = async (
  tx: Prisma.TransactionClient,
  input: PlanTransferCopyInput,
): Promise<TransferCopyPlan> => {
  const space = input.targetSpace
  const destinationFolder = input.parentPageId ? await tx.knowledgePage.findFirst({
    where: { id: input.parentPageId, organizationId: input.organizationId, spaceId: space.id, deletedAt: null },
    select: { taskId: true },
  }) : null
  const taskId = input.taskId ?? destinationFolder?.taskId
  if (input.taskId && (space.visibility !== 'project' || input.parentPageId)) {
    throw new KnowledgeConflictError('Ticket documents require a project Documents space.')
  }
  if (input.taskId) {
    const documents = await tx.knowledgeSpace.findFirst({ where: {
      id: space.id, organizationId: input.organizationId, projectId: space.projectId,
      deletedAt: null, metadata: { path: ['projectDocuments'], equals: true },
    }, select: { id: true } })
    if (!documents) throw new KnowledgeConflictError('Ticket copies require the project Documents root.')
    await tx.$queryRaw(Prisma.sql`
      SELECT id FROM tasks WHERE id = ${input.taskId}::uuid
        AND organization_id = ${input.organizationId}::uuid AND project_id = ${space.projectId}::uuid FOR SHARE
    `)
  }
  const destinationTask = taskId ? await tx.task.findFirst({
    where: { id: taskId, organizationId: input.organizationId, projectId: space.projectId },
    select: { id: true },
  }) : null
  if (input.taskId && !destinationTask) throw new KnowledgeConflictError('The destination ticket is unavailable.')
  const destinationTaskId = destinationTask?.id ?? null
  const idMap: TransferCopyPlan['idMap'] = []
  const newIdBySourceId = new Map(input.copiedPageIds)
  const attachmentWork: TransferCopyAttachmentWork[] = []
  // A copy is a new page each: a sync client learns every one of them.
  const changes: KnowledgeChangeInput[] = []
  const actor = knowledgeChangeAuthor(input.actor.actorType, input.actor.actorId)
  let rootPosition = input.startPosition

  // `nodes` is already parent-before-child (`ORDER BY depth`), which is what
  // makes the id map complete by the time a child needs its parent's new id.
  for (const node of input.nodes) {
    const source = await tx.knowledgePage.findUnique({
      where: { id: node.id },
      select: {
        title: true, summary: true, metadata: true, kind: true, status: true,
        position: true, labels: { select: { name: true, normalizedName: true } },
      },
    })
    if (!source) continue

    const parentPageId = node.isRoot
      ? input.parentPageId
      : (node.parentPageId ? newIdBySourceId.get(node.parentPageId) ?? null : null)
    if (!node.isRoot && !parentPageId) throw new Error('Copied parent is unavailable')
    const position = node.isRoot ? rootPosition : source.position
    const taskId = node.isRoot ? destinationTaskId : null
    if (node.isRoot) rootPosition += 1

    const created = await tx.knowledgePage.create({
      data: {
        spaceId: space.id,
        organizationId: input.organizationId,
        projectId: space.projectId,
        teamId: space.teamId,
        channelId: space.channelId,
        threadId: space.threadId,
        userId: space.userId,
        visibility: space.visibility as never,
        sensitivityTier: space.sensitivityTier as never,
        privateToAgentId: space.privateToAgentId,
        title: source.title,
        summary: source.summary,
        metadata: copiedMetadata(source.metadata) ?? Prisma.DbNull,
        kind: source.kind,
        status: source.status,
        parentPageId,
        position,
        // Never the source's role: a copy of an agent's ordinary page is an
        // ordinary page, and its active instructions are refused outright.
        documentRole: 'knowledge',
        // Only the destination ticket can own a copied root.
        taskId,
        createdBy: input.actor.actorId,
      },
      select: { id: true, revision: true },
    })
    const change: KnowledgeChangeInput = {
      organizationId: input.organizationId, spaceId: space.id, kind: 'page_created', pageId: created.id,
      revision: created.revision, parentPageId, title: source.title, actor,
    }
    changes.push(change)
    newIdBySourceId.set(node.id, created.id)
    idMap.push({ sourcePageId: node.id, pageId: created.id })

    if (source.labels.length > 0) {
      await tx.pageLabel.createMany({
        data: source.labels.map((label) => ({
          organizationId: input.organizationId,
          pageId: created.id,
          name: label.name,
          normalizedName: label.normalizedName,
        })),
      })
    }

    const spreadsheet = source.kind === 'spreadsheet' ? await copySpreadsheetHead(tx, {
      organizationId: input.organizationId, sourcePageId: node.id, pageId: created.id,
    }) : null
    const version = await currentVersion(tx, node)
    if (!version && !spreadsheet) continue

    const copiedVersion = await tx.knowledgePageVersion.create({
      data: {
        pageId: created.id,
        versionNumber: 1,
        createdAt: await documentSaveTime(tx, space.projectId),
        body: spreadsheet?.body ?? version?.body,
        bodyRef: spreadsheet ? null : version?.bodyRef,
        // Pointed at the source's bytes only until phase two re-stores them;
        // `applyTransferCopyAttachments` overwrites this with the new row's id
        // and the rollback removes the page entirely if it cannot.
        attachmentId: null,
        sourceContentHash: spreadsheet?.sourceContentHash ?? version?.sourceContentHash,
        authorType: input.actor.actorType,
        authorId: input.actor.actorId,
        changeComment: `Copied from ${input.sourceSpaceName}`,
        trust: (version?.trust ?? 'explicitly_confirmed') as never,
        origin: 'user_authored',
      },
      select: { id: true },
    })
    change.versionId = copiedVersion.id

    // Provenance travels with content: §4.1 has already judged the destination
    // able to satisfy these, but the rows must exist so a later move of the
    // copy is judged on the truth rather than on an empty basis.
    if (version) await tx.$executeRaw(Prisma.sql`
      INSERT INTO knowledge_page_version_basis_scopes
        (version_id, organization_id, scope_type, scope_id)
      SELECT ${copiedVersion.id}::uuid, organization_id, scope_type, scope_id
      FROM knowledge_page_version_basis_scopes
      WHERE version_id = ${version.id}::uuid
      ON CONFLICT DO NOTHING
    `)
    if (version) await tx.$executeRaw(Prisma.sql`
      INSERT INTO knowledge_page_version_disclosure_sources
        (version_id, organization_id, source_channel_id, source_author_user_id)
      SELECT ${copiedVersion.id}::uuid, organization_id, source_channel_id, source_author_user_id
      FROM knowledge_page_version_disclosure_sources
      WHERE version_id = ${version.id}::uuid
      ON CONFLICT DO NOTHING
    `)

    if (source.status === 'published') {
      await tx.knowledgePage.update({
        where: { id: created.id },
        data: { publishedVersionId: copiedVersion.id },
      })
      // Chunks + links + the embed enqueue, exactly as an ordinary publish
      // does. A folder returns early inside; a file node has no body and
      // chunks nothing until the extract job runs.
      await indexVersionChunks(
        tx,
        input.providerOptions ?? {},
        {
          id: created.id,
          organizationId: input.organizationId,
          projectId: space.projectId,
          teamId: space.teamId,
          channelId: space.channelId,
          threadId: space.threadId,
          userId: space.userId,
          visibility: space.visibility,
          sensitivityTier: space.sensitivityTier,
          privateToAgentId: space.privateToAgentId,
          taskId,
          kind: source.kind,
        },
        { id: copiedVersion.id, body: spreadsheet?.body ?? version?.body ?? null },
      )
    }

    if (spreadsheet) {
      attachmentWork.push({ bytes: spreadsheet.xlsx, filename: source.title + '.xlsx',
        newPageId: created.id, newVersionId: copiedVersion.id })
      await tx.spreadsheetHead.update({ where: { pageId: created.id },
        data: { snapshotVersionId: copiedVersion.id } })
    } else if (version?.attachmentId) {
      attachmentWork.push({
        sourceAttachmentId: version.attachmentId,
        newPageId: created.id,
        newVersionId: copiedVersion.id,
      })
    }
    const drawer = await tx.attachment.findMany({
      where: { knowledgePageId: node.id, organizationId: input.organizationId },
      select: { id: true, mime: true },
    })
    for (const attachment of drawer) {
      if (attachment.id === version?.attachmentId || attachment.mime === 'application/vnd.ironcalc') continue
      attachmentWork.push({
        sourceAttachmentId: attachment.id,
        newPageId: created.id,
        newVersionId: null,
      })
    }
  }

  await recordKnowledgeChanges(tx, changes)
  return { idMap, attachmentWork }
}

/**
 * Undo the rows a plan wrote.
 *
 * The rows have to be committed before the bytes are stored — `FileService`
 * runs its quota admission in its own transaction on its own connection, and a
 * page row still invisible outside this one would make that a race at best —
 * so "a half-copy leaves nothing" is compensation, not a rollback. Deleting the
 * pages cascades their versions, chunks, labels and basis rows; the attachments
 * are freed by `applyTransferCopyAttachments`' own failure path.
 */
export const rollbackTransferCopy = async (
  prisma: PrismaClient,
  input: { organizationId: string; pageIds: readonly string[] },
): Promise<number> => {
  if (input.pageIds.length === 0) return 0
  return prisma.$transaction(async (tx) => {
    const pages = await tx.knowledgePage.findMany({
      where: { id: { in: [...input.pageIds] }, organizationId: input.organizationId },
      select: { id: true, spaceId: true, title: true, revision: true, parentPageId: true },
    })
    // Children first is not needed — `parent_page_id` is ON DELETE SET NULL and
    // every id in the map is deleted in the same statement.
    const deleted = await tx.knowledgePage.deleteMany({
      where: { id: { in: pages.map((page) => page.id) }, organizationId: input.organizationId },
    })
    // The copy's `page_created` rows may already have been read; each page
    // that goes is journalled as gone.
    await recordKnowledgeChanges(tx, pages.map((page) => ({
      organizationId: input.organizationId, spaceId: page.spaceId, kind: 'page_archived' as const,
      pageId: page.id, revision: page.revision, parentPageId: page.parentPageId, title: page.title,
      actor: SYSTEM_KNOWLEDGE_CHANGE_ACTOR,
    })))
    return deleted.count
  })
}
