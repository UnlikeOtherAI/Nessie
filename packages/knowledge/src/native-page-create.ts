import { documentSaveTime } from './draft-history.js'
import { type Prisma, type PrismaClient } from '@prisma/client'
import { resolveKnowledgeSpaceTeamId } from '@nessie/db'
import { admitCreationSpace } from './native-create-space.js'
import { assertPackageContent } from './document-package.js'
import { KnowledgeConflictError } from './errors.js'
import { assertFolderHasNoContent } from './document-primitives.js'
import { replaceLabels } from './native-labels.js'
import { versionInclude } from './native-mappers.js'
import { resolveLinksToPage } from './native-links.js'
import { markdownProjectionForAttachment, indexVersionChunks } from './native-version-content.js'
import type { MarkdownProjection } from './markdown-projection.js'
import { persistVersionDisclosure } from './version-disclosure.js'
import { announceVersionCreated, type NativeKnowledgeProviderOptions } from './version-events.js'
import { fetchPage } from './native-page-read.js'
import { lockKnowledgeTreeMoves, nextKnowledgeSiblingPosition } from './native-tree-lock.js'
import { admitVersionAttachmentInTransaction } from './version-attachment-ownership.js'
import { knowledgeChangeAuthor, recordKnowledgeChange } from './change-journal.js'
import { importDocxAttachment, isDocxAttachment } from './docx-import.js'
import type { CreatePageInput, KnowledgePageRecord } from './types.js'

const assertTaskBelongsToSpaceProject = async (
  client: Prisma.TransactionClient,
  organizationId: string,
  projectId: string,
  taskId: string | null | undefined,
): Promise<void> => {
  if (!taskId) return
  const task = await client.task.findFirst({
    where: { id: taskId, organizationId, projectId },
    select: { id: true },
  })
  if (!task) throw new KnowledgeConflictError('Ticket not found in this knowledge space project')
}

/** Create a page and its initial version through the canonical writer path. */
export const createPageInTransaction = async (
  tx: Prisma.TransactionClient,
  options: NativeKnowledgeProviderOptions,
  input: CreatePageInput,
  preparedMarkdown?: MarkdownProjection | null,
): Promise<KnowledgePageRecord> => {
  const space = await admitCreationSpace(tx, input)
  if (options.importDocxOnCreate && input.kind === 'file' && input.attachmentId && !input.actorExecutorId) {
    const attachment = await tx.attachment.findUnique({ where: { id: input.attachmentId },
      select: { organizationId: true, filename: true, mime: true } })
    if (attachment?.organizationId === input.organizationId && isDocxAttachment(attachment)) {
      if (!options.readMarkdownAttachment) throw new KnowledgeConflictError('Word import requires a FileService reader')
      const imported = await importDocxAttachment(
        options.readMarkdownAttachment, input.attachmentId, input.organizationId,
      )
      input = { ...input, kind: 'document', body: imported.body,
        metadata: { ...input.metadata, docxImport: true, docxOriginalFilename: attachment.filename } }
    }
  }
  // A folder has no content, so it has no version: no body, no attachment, no
  // chunks, and no draft state to publish out of. Refusing content here rather
  // than dropping it keeps the caller honest — a folder that silently swallowed
  // a body would lose it with no way to notice.
  const isFolder = input.kind === 'folder'
  assertPackageContent(input.kind ?? 'document', input, true)
  try { assertFolderHasNoContent(input.kind ?? 'document', input) } catch (error) {
    throw new KnowledgeConflictError((error as Error).message)
  }
  const projection = preparedMarkdown !== undefined ? preparedMarkdown : !isFolder && input.attachmentId
    ? await markdownProjectionForAttachment(tx, options, input.organizationId, input.attachmentId)
    : null
  if (projection && (input.body !== undefined || input.bodyRef !== undefined)) {
    throw new KnowledgeConflictError(
      'Markdown attachment versions cannot supply an independent body',
    )
  }
  await assertTaskBelongsToSpaceProject(tx, input.organizationId, space.projectId, input.taskId)
  if (input.parentPageId) {
    const parent = await tx.knowledgePage.findFirst({
      where: {
        id: input.parentPageId, organizationId: input.organizationId, spaceId: input.spaceId,
        deletedAt: null, status: { not: 'archived' }, kind: 'folder',
      },
      select: { id: true },
    })
    if (!parent) throw new KnowledgeConflictError('Parent must be a folder')
  }
  await lockKnowledgeTreeMoves(tx, input.spaceId)
  const position = input.position ?? await nextKnowledgeSiblingPosition(tx, input.spaceId, input.parentPageId)
  const teamId = input.teamId ?? space.teamId
    ?? await resolveKnowledgeSpaceTeamId(tx, { organizationId: input.organizationId, spaceId: space.id })
  const page = await tx.knowledgePage.create({
    data: {
      ...(input.id ? { id: input.id } : {}),
      title: input.title,
      summary: input.summary ?? null,
      metadata: input.metadata as Prisma.InputJsonValue,
      documentRole: input.documentRole ?? 'knowledge',
      kind: input.kind ?? 'document',
      // Folders have no publish step; spreadsheets are live workbooks whose
      // snapshots are recovery versions, not drafts awaiting publication.
      ...(isFolder || input.kind === 'spreadsheet' || input.kind === 'package' ? { status: 'published' as const } : {}),
      spaceId: input.spaceId,
      parentPageId: input.parentPageId ?? null,
      position,
      organizationId: input.organizationId,
      projectId: space.projectId,
      teamId,
      channelId: input.channelId ?? space.channelId,
      threadId: input.threadId ?? space.threadId,
      userId: input.userId ?? space.userId,
      visibility: input.visibility ?? space.visibility,
      sensitivityTier: input.sensitivityTier ?? space.sensitivityTier,
      privateToAgentId: input.privateToAgentId ?? space.privateToAgentId,
      taskId: input.taskId ?? null,
      createdBy: input.createdBy,
    },
  })
  await resolveLinksToPage(tx, {
    organizationId: input.organizationId,
    pageId: page.id,
    title: page.title,
  })
  // Labels before the version is announced: a label-filtered watcher reads
  // the page as this save leaves it.
  await replaceLabels(tx, { labels: input.labels, organizationId: input.organizationId, pageId: page.id })
  let versionId: string | null = null
  if (!isFolder) {
    await admitVersionAttachmentInTransaction(tx, input.organizationId, input.attachmentId)
    const version = await tx.knowledgePageVersion.create({
      data: {
        pageId: page.id,
        versionNumber: 1,
        createdAt: await documentSaveTime(tx, page.projectId),
        ...(input.retainForRun ? { draftPinned: true } : {}),
        body: projection?.body ?? input.body ?? null,
        bodyRef: projection ? null : input.bodyRef ?? null,
        attachmentId: input.attachmentId ?? null,
        sourceContentHash: projection?.sourceContentHash ?? null,
        authorType: input.authorType,
        authorId: input.authorId,
        changeComment: input.changeComment ?? null,
        origin: input.origin ?? 'user_authored',
        trust: input.trust ?? 'unverified_import',
      },
      include: versionInclude,
    })
    await persistVersionDisclosure(tx, {
      disclosure: input,
      organizationId: input.organizationId,
      versionId: version.id,
    })
    await indexVersionChunks(tx, options, page, version, input.inferenceOrigin)
    await announceVersionCreated(tx, options, page, version)
    versionId = version.id
  }
  // Last: the journal lock is the transaction's final one.
  await recordKnowledgeChange(tx, {
    organizationId: input.organizationId, spaceId: page.spaceId, kind: 'page_created', pageId: page.id,
    versionId, revision: page.revision, parentPageId: page.parentPageId, title: page.title,
    actor: knowledgeChangeAuthor(input.authorType, input.authorId, input.actorExecutorId),
  })
  const created = await fetchPage(tx, input.organizationId, page.id)
  if (!created) throw new Error('Created page could not be loaded')
  return created
}

export const createPage = (
  prisma: PrismaClient,
  options: NativeKnowledgeProviderOptions,
  input: CreatePageInput,
): Promise<KnowledgePageRecord> => prisma.$transaction((tx) => createPageInTransaction(tx, options, input))
