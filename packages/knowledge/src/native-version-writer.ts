import { assertPackageContent } from './document-package.js'
import { SPREADSHEET_ENGINE_VERSION } from '@nessie/schemas'
import { lockSpreadsheetPage } from './spreadsheet/head.js'
import { admitVersionAttachmentInTransaction } from './version-attachment-ownership.js'
import { Prisma, type PrismaClient } from '@prisma/client'
import { KnowledgeConflictError, KnowledgeFileVersionConflictError } from './errors.js'
import { replaceLabels } from './native-labels.js'
import { mapVersion, versionInclude } from './native-mappers.js'
import { resolveLinksToPage } from './native-links.js'
import { markdownProjectionForAttachment, indexVersionChunks } from './native-version-content.js'
export { markdownProjectionForAttachment, indexVersionChunks } from './native-version-content.js'
import { KnowledgePageRevisionConflictError } from './types.js'
import { mergeVersionDisclosure, persistVersionDisclosure } from './version-disclosure.js'
import { announceVersionCreated, type NativeKnowledgeProviderOptions } from './version-events.js'
import { fetchPage } from './native-page-read.js'
export { fetchPage } from './native-page-read.js'
export { createPage } from './native-page-create.js'
import { coreDocumentFilename } from './agent-core-contract.js'
import { loadAmendmentBase } from './native-amendment-base.js'
import { getMutablePage } from './page-write-admission.js'
export { getMutablePage } from './page-write-admission.js'
import { knowledgeChangeAuthor, recordKnowledgeChange } from './change-journal.js'
import {
  autosaveChangesContent,
  isCollapsibleVersion,
  isOwnOpenVersion,
  releaseCollapsedVersion,
  supersededAttachment,
} from './version-collapse.js'
import type {
  AddFileVersionInput,
  AddedFileVersion,
  RestorePageVersionInput,
  UpdatePageInput,
} from './types.js'

export type {
  KnowledgePagePublishedEvent,
  KnowledgeVersionCreatedEvent,
  KnowledgeVersionIndexedEvent,
  NativeKnowledgeProviderOptions,
} from './version-events.js'

const VERSION_CREATE_MAX_ATTEMPTS = 3
export const nextVersionNumber = async (
  tx: Prisma.TransactionClient,
  pageId: string,
): Promise<number> => {
  const latest = await tx.knowledgePageVersion.findFirst({
    where: { pageId },
    orderBy: { versionNumber: 'desc' },
    select: { versionNumber: true },
  })
  return (latest?.versionNumber ?? 0) + 1
}

const isVersionNumberConflict = (error: unknown): boolean => {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== 'P2002') {
    return false
  }
  const target = error.meta?.['target']
  if (Array.isArray(target)) {
    const columns = new Set(
      target.filter((value): value is string => typeof value === 'string'),
    )
    return (
      (columns.has('page_id') || columns.has('pageId')) &&
      (columns.has('version_number') || columns.has('versionNumber'))
    )
  }
  return (
    typeof target === 'string' &&
    (target.includes('knowledge_page_versions_page_version_key') ||
      (target.includes('page_id') && target.includes('version_number')))
  )
}

export const withVersionNumberRetry = async <T>(operation: () => Promise<T>): Promise<T> => {
  for (let attempt = 1; attempt <= VERSION_CREATE_MAX_ATTEMPTS; attempt += 1) {
    try {
      return await operation()
    } catch (error) {
      if (!isVersionNumberConflict(error)) throw error
      if (attempt === VERSION_CREATE_MAX_ATTEMPTS) {
        throw new KnowledgeConflictError('Knowledge page version conflict')
      }
    }
  }
  throw new KnowledgeConflictError('Knowledge page version conflict')
}

export const restoreVersion = async (
  prisma: PrismaClient,
  options: NativeKnowledgeProviderOptions,
  input: RestorePageVersionInput,
) =>
  withVersionNumberRetry(() => prisma.$transaction(async (tx) => {
    const page = await getMutablePage(tx, input.organizationId, input.pageId)
    if (!page) return null
    if (page.coreDocumentFor && input.authorType !== 'user') {
      throw new KnowledgeConflictError('Only an authorized person may restore required agent instructions')
    }
    const version = await tx.knowledgePageVersion.findFirst({
      where: { id: input.versionId, pageId: input.pageId },
      include: versionInclude,
    })
    if (!version) return null
    assertPackageContent(page.kind, version, true)
    const current = await tx.knowledgePageVersion.findFirst({
      where: { pageId: input.pageId }, orderBy: { versionNumber: 'desc' }, include: versionInclude,
    })
    const projection = version.attachmentId
      ? await markdownProjectionForAttachment(tx, options, input.organizationId, version.attachmentId)
      : null
    await admitVersionAttachmentInTransaction(tx, input.organizationId, version.attachmentId)
    const restored = await tx.knowledgePageVersion.create({
      data: {
        pageId: input.pageId,
        versionNumber: await nextVersionNumber(tx, input.pageId),
        body: projection?.body ?? version.body,
        bodyRef: projection ? null : version.bodyRef,
        attachmentId: version.attachmentId,
        sourceContentHash: projection?.sourceContentHash ?? version.sourceContentHash,
        authorType: input.authorType,
        authorId: input.authorId,
        changeComment: input.changeComment ?? `Restored version ${version.versionNumber}`,
        origin: input.origin ?? version.origin,
        trust: input.trust ?? version.trust,
      },
    })
    await persistVersionDisclosure(tx, {
      disclosure: mergeVersionDisclosure(current ?? undefined, mergeVersionDisclosure(version, input)),
      organizationId: input.organizationId, versionId: restored.id,
    })
    await indexVersionChunks(tx, options, page, restored)
    await announceVersionCreated(tx, options, page, restored)
    // The revision is the page's one guard for content, placement and lifecycle.
    await tx.knowledgePage.update({
      where: { id: input.pageId }, data: { openVersionId: null,
        status: page.kind === 'package' ? 'published' : 'draft', revision: { increment: 1 } },
    })
    await journalVersion(tx, input, page, restored.id, page.revision + 1)
    return fetchPage(tx, input.organizationId, input.pageId)
  }))

export const addFileVersion = async (
  prisma: PrismaClient,
  options: NativeKnowledgeProviderOptions,
  input: AddFileVersionInput,
): Promise<AddedFileVersion | null> =>
  withVersionNumberRetry(async () => {
    const projection = await markdownProjectionForAttachment(
      prisma,
      options,
      input.organizationId,
      input.attachmentId,
    )
    const version = await prisma.$transaction((tx) => addFileVersionInTransaction(tx, options, input, projection))
    if (input.invalidateHtmlPreview && version?.attachmentId === input.attachmentId) {
      await options.onFileChanged?.({ organizationId: input.organizationId, pageId: input.pageId })
        .catch(() => undefined)
    }
    return version
  })

/**
 * `addFileVersion` inside a caller's transaction — a folder-sync upload stores
 * the bytes, the version and its operation receipt in one. The caller reads the
 * Markdown projection first (`markdownProjectionForAttachment`), because the
 * attachment row it names may not be visible outside this transaction yet, and
 * retries a version-number collision itself (`withVersionNumberRetry`).
 */
export const addFileVersionInTransaction = async (
  tx: Prisma.TransactionClient,
  options: NativeKnowledgeProviderOptions,
  input: AddFileVersionInput,
  projection: Awaited<ReturnType<typeof markdownProjectionForAttachment>>,
): Promise<AddedFileVersion | null> => {
  if (input.spreadsheetSnapshotSeq !== undefined) await lockSpreadsheetPage(tx, input.pageId)
  const page = await getMutablePage(tx, input.organizationId, input.pageId)
  if (!page) return null
  if (input.expectedSpaceId !== undefined && page.spaceId !== input.expectedSpaceId) {
    throw new KnowledgeFileVersionConflictError()
  }
  assertPackageContent(page.kind, input)
  if (page.coreDocumentFor) {
    if (input.authorType !== 'user') {
      throw new KnowledgeConflictError('Only an authorized person may edit required agent instructions')
    }
    if (!projection) {
      throw new KnowledgeConflictError('Required agent instructions must remain Markdown files')
    }
    const attachment = await tx.attachment.findUnique({
      where: { id: input.attachmentId },
      select: { filename: true },
    })
    if (attachment?.filename !== coreDocumentFilename(page.coreDocumentFor.role)) {
      throw new KnowledgeConflictError(
        `Required agent instructions must keep the filename ${coreDocumentFilename(page.coreDocumentFor.role)}`,
      )
    }
  }
  // A spreadsheet's body is a projection of the engine's workbook, which
  // the stored xlsx cannot reproduce here, and its identity is that
  // projection's hash rather than a hash of the bytes. Every other kind
  // keeps the rule that FileService bytes are the only authority.
  if ((input.body !== undefined || input.sourceContentHash !== undefined)
    && page.kind !== 'spreadsheet') {
    throw new KnowledgeConflictError(
      'File versions must derive their body from the attachment bytes',
    )
  }
  const latest = await tx.knowledgePageVersion.findFirst({
    where: { pageId: input.pageId },
    orderBy: { versionNumber: 'desc' },
    include: versionInclude,
  })
  if (input.expectedLatestVersionId && latest?.id !== input.expectedLatestVersionId) {
    throw new KnowledgeFileVersionConflictError()
  }
  const intent = input.versionIntent
  const author = { id: input.authorId, type: input.authorType }
  const contentHash = projection?.sourceContentHash ?? input.sourceContentHash ?? null
  // An autosaving editor resends the whole file; the same bytes write no version.
  if (intent !== undefined && latest && contentHash !== null && latest.sourceContentHash === contentHash
    && !(intent === 'version' && input.changeComment)) {
    if (intent === 'version' && page.openVersionId) {
      await tx.knowledgePage.update({ where: { id: input.pageId }, data: { openVersionId: null } })
    }
    return { ...mapVersion(latest)!, releasedAttachmentId: input.attachmentId }
  }
  const collapses = intent !== undefined
    && await isCollapsibleVersion(tx, { author, latest, page })
  await admitVersionAttachmentInTransaction(tx, input.organizationId, input.attachmentId)
  // The page write lock is held from before the latest-version read until commit.
  const versionNumber = collapses && latest
    ? await releaseCollapsedVersion(tx, latest)
    : (latest?.versionNumber ?? 0) + 1
  const version = await tx.knowledgePageVersion.create({
    data: {
      pageId: input.pageId,
      versionNumber,
      body: projection?.body ?? input.body ?? null,
      attachmentId: input.attachmentId,
      sourceContentHash: projection?.sourceContentHash ?? input.sourceContentHash ?? null,
      authorType: input.authorType,
      authorId: input.authorId,
      changeComment: input.changeComment ?? null,
      origin: input.origin ?? 'user_authored',
      trust: input.trust ?? 'unverified_import',
    },
    include: versionInclude,
  })
  if (input.spreadsheetSnapshotSeq !== undefined) {
    const seq = BigInt(input.spreadsheetSnapshotSeq)
    const saved = await tx.$executeRaw(Prisma.sql`
      UPDATE spreadsheet_heads SET snapshot_version_id = ${version.id}::uuid, snapshot_seq = ${seq},
        batches_since_snapshot = (head_seq - ${seq})::integer, updated_at = now()
      WHERE page_id = ${input.pageId}::uuid AND snapshot_seq <= ${seq} AND head_seq >= ${seq}
        AND engine_version = ${SPREADSHEET_ENGINE_VERSION}
    `)
    if (!saved) throw new KnowledgeConflictError('A newer workbook snapshot has already been saved')
  }
  await persistVersionDisclosure(tx, {
    disclosure: mergeVersionDisclosure(latest ?? undefined, input),
    organizationId: input.organizationId, versionId: version.id,
  })
  await tx.knowledgePage.update({
    where: { id: input.pageId },
    data: {
      openVersionId: intent === 'autosave' ? version.id : null,
      revision: { increment: 1 },
      // A workbook snapshot seals the already-live content; it is not
      // a human publication approval or a change to disclosure grants.
      ...(page.kind === 'spreadsheet' ? { status: 'published', publishedVersionId: version.id } : {}),
    },
  })
  await indexVersionChunks(tx, options, page, version, input.inferenceOrigin)
  await announceVersionCreated(tx, options, page, version)
  const releasedAttachmentId = collapses && latest
    ? await supersededAttachment(tx, latest.attachmentId)
    : null
  await journalVersion(tx, input, page, version.id, page.revision + 1)
  return { ...mapVersion(version)!, releasedAttachmentId }
}

export const updatePage = async (
  prisma: PrismaClient,
  options: NativeKnowledgeProviderOptions,
  pageId: string,
  input: UpdatePageInput,
) =>
  withVersionNumberRetry(() => prisma.$transaction((tx) => updatePageInTransaction(tx, options, pageId, input)))

/**
 * `updatePage` inside a caller's transaction, so a folder-sync write and its
 * operation receipt commit together. Like every writer it journals last; the
 * caller takes no lock after it returns.
 */
export const updatePageInTransaction = async (
  tx: Prisma.TransactionClient,
  options: NativeKnowledgeProviderOptions,
  pageId: string,
  input: UpdatePageInput,
) => {
  const existing = await getMutablePage(tx, input.organizationId, pageId)
  if (!existing) return null
  assertPackageContent(existing.kind, input)
  if (existing.kind === 'package' && input.body !== undefined && input.expectedRevision === undefined) {
    throw new KnowledgeConflictError('Package edits require the revision that was read')
  }
  if (existing.coreDocumentFor) {
    if (input.authorType !== 'user') {
      throw new KnowledgeConflictError('Only an authorized person may edit required agent instructions')
    }
    const filename = coreDocumentFilename(existing.coreDocumentFor.role)
    if (input.title !== undefined && input.title !== filename) {
      throw new KnowledgeConflictError(`Required agent instructions must keep the filename ${filename}`)
    }
    if (input.visibility !== undefined || input.sensitivityTier !== undefined) {
      throw new KnowledgeConflictError('Required agent instructions inherit the document home access scope')
    }
  }
  if (existing.kind === 'file' && (input.body !== undefined || input.bodyRef !== undefined)) {
    throw new KnowledgeConflictError('File versions must be created from their attachment bytes')
  }
  // A spreadsheet's body is written by `createSpreadsheetSnapshot` from the
  // engine's own projection. Letting the generic page editor set it would
  // put a second author on the text that feeds search, with no workbook
  // behind it — and the editor is not the doorway to a spreadsheet anyway.
  if (existing.kind === 'spreadsheet' && (input.body !== undefined || input.bodyRef !== undefined)) {
    throw new KnowledgeConflictError(
      'Spreadsheet versions are written by saving a version of the workbook',
    )
  }
  if (input.expectedRevision !== undefined && existing.revision !== input.expectedRevision) {
    throw new KnowledgePageRevisionConflictError(existing.revision)
  }
  // A folder has no content, so nothing done to one creates a version.
  //
  // Without this arm a rename wrote a version row and, through the
  // `status: 'draft'` below, quietly unpublished the folder — and
  // `publishPage` refuses a folder outright, so there was no way back: one
  // rename turned a published folder into a permanent draft. `createPage`
  // has refused content on a folder since folders became a kind; this is the
  // same rule on the update path, which it was missing.
  const contentChanged = input.body !== undefined || input.bodyRef !== undefined
    || input.baseVersionId !== undefined
    || input.basisScopes !== undefined || input.disclosureSources !== undefined
    || input.title !== undefined || input.summary !== undefined || input.labels !== undefined
  if (existing.kind === 'folder'
    && (input.body !== undefined || input.bodyRef !== undefined)) {
    throw new KnowledgeConflictError('A folder page cannot carry content')
  }
  const createsVersion = existing.kind !== 'folder' && contentChanged
  const publishOnSave = input.publishOnSave && existing.status === 'published'
    && existing.kind === 'document' && input.authorType === 'user'
  const intent = input.versionIntent
  const author = { id: input.authorId, type: input.authorType }
  let written: Parameters<typeof announceVersionCreated>[3] | null = null
  // The person's own open version a `version` save closes without rewriting.
  let sealed: { id: string } | null = null
  const previous = createsVersion ? await loadAmendmentBase(tx, existing, input) : null
  // An autosaving editor sends the whole object, so presence is not change.
  const differs = intent === undefined
    || await autosaveChangesContent(tx, { latest: previous, page: existing, update: input })
  if (createsVersion && !differs && intent === 'version' && isOwnOpenVersion(existing, previous, author)) {
    sealed = previous
  }
  if (createsVersion && differs) {
    const collapses = intent !== undefined && input.baseVersionId === undefined
      && await isCollapsibleVersion(tx, { author, latest: previous, page: existing })
    await admitVersionAttachmentInTransaction(tx, input.organizationId, previous?.attachmentId)
    const versionNumber = collapses && previous
      ? await releaseCollapsedVersion(tx, previous)
      : await nextVersionNumber(tx, pageId)
    const version = await tx.knowledgePageVersion.create({
      data: {
        pageId,
        versionNumber,
        body: input.body ?? previous?.body ?? null,
        bodyRef: input.bodyRef ?? previous?.bodyRef ?? null,
        attachmentId: previous?.attachmentId ?? null,
        sourceContentHash: previous?.sourceContentHash ?? null,
        authorType: input.authorType,
        authorId: input.authorId,
        changeComment: input.changeComment ?? null,
        origin: input.origin ?? 'user_authored',
        trust: input.trust ?? 'unverified_import',
      },
    })
    await persistVersionDisclosure(tx, {
      disclosure: mergeVersionDisclosure(previous ?? undefined, input),
      organizationId: input.organizationId, versionId: version.id,
    })
    await indexVersionChunks(tx, options, existing, version)
    written = version
  }
  // An autosave never publishes: the save that seals it does, so readers of
  // an owner's published document keep the published text while they type.
  const publishes = Boolean(publishOnSave && intent !== 'autosave' && (written ?? sealed))
  const settledVersionId = written?.id ?? sealed?.id ?? null
  const rowFieldsChange = input.metadata !== undefined || input.visibility !== undefined
    || input.sensitivityTier !== undefined
  if (intent !== undefined && !differs && !publishes && !rowFieldsChange) {
    // Nothing the page shows changed, so its revision stays where every
    // open editor read it; a `version` save only closes the open version.
    if (intent === 'version' && existing.openVersionId) {
      await tx.knowledgePage.update({ where: { id: pageId }, data: { openVersionId: null } })
    }
    return fetchPage(tx, input.organizationId, pageId)
  }
  const updated = await tx.knowledgePage.updateMany({
    where: {
      id: pageId,
      organizationId: input.organizationId,
      ...(input.expectedRevision !== undefined ? { revision: input.expectedRevision } : {}),
    },
    data: {
      ...(input.title !== undefined ? { title: input.title } : {}),
      ...(input.summary !== undefined ? { summary: input.summary } : {}),
      ...(input.metadata !== undefined ? { metadata: input.metadata as Prisma.InputJsonValue } : {}),
      ...(input.visibility !== undefined ? { visibility: input.visibility } : {}),
      ...(input.sensitivityTier !== undefined ? { sensitivityTier: input.sensitivityTier } : {}),
      ...(written || publishes ? {
        // An owner's autosave keeps a published page published; its newer
        // head waits for the sealing save to publish it.
        status: existing.kind === 'spreadsheet' || existing.kind === 'package' || publishes || (publishOnSave && intent === 'autosave')
          ? 'published' as const : 'draft' as const,
        ...(publishes ? { publishedVersionId: settledVersionId } : {}),
      } : {}),
      ...(intent === 'autosave' && written ? { openVersionId: written.id } : {}),
      ...(intent === 'version' || (intent === undefined && written) ? { openVersionId: null } : {}),
      revision: { increment: 1 },
    },
  })
  if (updated.count === 0 && input.expectedRevision !== undefined) {
    const current = await getMutablePage(tx, input.organizationId, pageId)
    if (!current) return null
    throw new KnowledgePageRevisionConflictError(current.revision)
  }
  if (input.title !== undefined) {
    await resolveLinksToPage(tx, { organizationId: input.organizationId, pageId, title: input.title })
  }
  await replaceLabels(tx, { labels: input.labels, organizationId: input.organizationId, pageId })
  // Announced last, so a watcher reads the page's labels as this save leaves them.
  if (written) await announceVersionCreated(tx, options, existing, written)
  if (publishes && settledVersionId && options.onPagePublished) {
    await options.onPagePublished(tx, {
      actorUserId: input.authorId, organizationId: input.organizationId,
      pageId, projectId: existing.projectId, spaceId: existing.spaceId,
      versionId: settledVersionId,
    })
  }
  // One row for the save: a new version, else a publication, else a change
  // to the page row alone (its title, or its other row fields).
  await recordKnowledgeChange(tx, {
    organizationId: input.organizationId, spaceId: existing.spaceId, pageId,
    kind: written ? 'version_created' : publishes ? 'page_published' : 'page_renamed',
    versionId: written?.id ?? (publishes ? settledVersionId : null),
    revision: existing.revision + 1, parentPageId: existing.parentPageId,
    title: input.title ?? existing.title,
    actor: knowledgeChangeAuthor(input.authorType, input.authorId, input.actorExecutorId),
  })
  return fetchPage(tx, input.organizationId, pageId)
}

/** Journal one new version, as the writer's last lock. */
const journalVersion = (
  tx: Prisma.TransactionClient,
  input: { organizationId: string; authorType: string; authorId: string; actorExecutorId?: string | null },
  page: { id: string; spaceId: string; parentPageId: string | null; title: string },
  versionId: string,
  revision: number,
) => recordKnowledgeChange(tx, {
  organizationId: input.organizationId, spaceId: page.spaceId, kind: 'version_created', pageId: page.id,
  versionId, revision, parentPageId: page.parentPageId, title: page.title,
  actor: knowledgeChangeAuthor(input.authorType, input.authorId, input.actorExecutorId),
})
