import { currentVersionOrder } from './version-order.js'
import { activeDraft, writeDraft } from './active-draft.js'
import { invalidateKnowledgePublication } from './publication-review.js'
import { assertPackageContent } from './document-package.js'
import { SPREADSHEET_ENGINE_VERSION } from '@nessie/schemas'
import { isHtmlFilePage } from './html-source.js'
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
  isOwnOpenVersion,
  supersededAttachment,
} from './version-collapse.js'
import type {
  AddFileVersionInput,
  AddedFileVersion,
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
    orderBy: currentVersionOrder,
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
    (target.includes('knowledge_page_versions_page_version') ||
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
    orderBy: currentVersionOrder,
    include: versionInclude,
  })
  if (input.expectedLatestVersionId && latest?.id !== input.expectedLatestVersionId) {
    throw new KnowledgeFileVersionConflictError()
  }
  if (input.requireObservedDraft && activeDraft(page, latest)
    && (input.expectedLatestVersionId === undefined || input.expectedDraftRevision === undefined)) {
    throw new KnowledgeFileVersionConflictError()
  }
  const currentDraftRevision = latest?.draftRevision ?? 0
  if ((input.expectedDraftRevision !== undefined && input.expectedDraftRevision !== currentDraftRevision)
    || (input.expectedRevision !== undefined && input.expectedRevision !== page.revision)
    || (input.expectedLatestVersionId !== undefined && input.expectedDraftRevision === undefined
      && input.expectedRevision === undefined && currentDraftRevision > 0)) {
    throw new KnowledgeFileVersionConflictError()
  }
  const intent = input.versionIntent
  const contentHash = projection?.sourceContentHash ?? input.sourceContentHash ?? null
  // An autosaving editor resends the whole file; the same bytes write no version.
  if (intent !== undefined && latest && contentHash !== null && latest.sourceContentHash === contentHash
    && !(intent === 'version' && input.changeComment)) {
    if (intent === 'version' && page.openVersionId) {
      await tx.knowledgePage.update({ where: { id: input.pageId }, data: { openVersionId: null } })
    }
    const releasedAttachmentId = input.attachmentId === latest.attachmentId ? null : input.attachmentId
    return { ...mapVersion(latest)!, releasedAttachmentId }
  }
  await admitVersionAttachmentInTransaction(tx, input.organizationId, input.attachmentId)
  const replaced = activeDraft(page, latest)
  // A person's sitting on a web page is one step: its first save leaves the page it began from to go back to.
  const beginsSitting = intent !== undefined && isHtmlFilePage(page)
    && !isOwnOpenVersion(page, latest, { id: input.authorId, type: input.authorType })
  const version = await writeDraft(tx, page, latest, {
    body: projection?.body ?? input.body ?? null,
    ...(input.retainForRun || input.keepStep ? { draftPinned: true } : {}),
    keepReplaced: input.keepStep || beginsSitting,
    bodyRef: null,
    attachmentId: input.attachmentId,
    sourceContentHash: contentHash,
    authorType: input.authorType,
    authorId: input.authorId,
    changeComment: input.changeComment === undefined ? replaced?.changeComment ?? null : input.changeComment,
    origin: input.origin ?? (input.authorType === 'agent' ? 'agent_authored' : 'user_authored'),
    trust: input.trust ?? 'unverified_import',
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
      ...(page.kind === 'spreadsheet' ? { status: 'published', publishedVersionId: version.id }
        : page.kind === 'file' ? { status: 'draft' } : {}),
    },
  })
  await indexVersionChunks(tx, options, page, version, input.inferenceOrigin, version.id === replaced?.id, latest)
  await announceVersionCreated(tx, options, page, version)
  const record = mapVersion({ ...version,
    ...mergeVersionDisclosure(latest ?? undefined, input),
  })!
  await input.onVersionWritten?.(tx, record)
  const releasedAttachmentId = replaced?.id === version.id
    ? await supersededAttachment(tx, replaced.attachmentId, page, input)
    : null
  await journalVersion(tx, input, page, version.id, page.revision + 1)
  return { ...record, releasedAttachmentId }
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
  const amendment = createsVersion ? await loadAmendmentBase(tx, existing, input) : null
  const { latest: previous, base } = amendment ?? { latest: null, base: null }
  if (input.requireObservedDraft && input.expectedRevision === undefined && activeDraft(existing, previous)) {
    throw new KnowledgePageRevisionConflictError(existing.revision)
  }
  // An autosaving editor sends the whole object, so presence is not change.
  const differs = intent === undefined
    || await autosaveChangesContent(tx, { latest: previous, page: existing, update: input })
  if (createsVersion && !differs && intent === 'version' && isOwnOpenVersion(existing, previous, author)) {
    sealed = previous
  }
  if (createsVersion && differs) {
    await admitVersionAttachmentInTransaction(tx, input.organizationId, previous?.attachmentId ?? base?.attachmentId)
    const version = await writeDraft(tx, existing, previous, {
      body: input.body !== undefined ? input.body : base?.body ?? null,
      bodyRef: input.bodyRef !== undefined ? input.bodyRef : base?.bodyRef ?? null,
      attachmentId: previous?.attachmentId ?? base?.attachmentId ?? null,
      sourceContentHash: previous?.sourceContentHash ?? base?.sourceContentHash ?? null,
      authorType: input.authorType,
      authorId: input.authorId,
      changeComment: input.changeComment === undefined
        ? activeDraft(existing, previous)?.changeComment ?? null : input.changeComment,
      origin: input.origin ?? (input.authorType === 'agent' ? 'agent_authored' : 'user_authored'),
      trust: input.trust ?? 'unverified_import',
    })
    await persistVersionDisclosure(tx, {
      disclosure: mergeVersionDisclosure(previous ?? undefined, mergeVersionDisclosure(base ?? undefined, input)),
      organizationId: input.organizationId, versionId: version.id,
    })
    await indexVersionChunks(tx, options, existing, version, undefined, version.id === previous?.id, previous ?? base)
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
  if (!written) await invalidateKnowledgePublication(tx, existing)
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
export const journalVersion = (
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
