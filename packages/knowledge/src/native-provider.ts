import { invalidateKnowledgePublication } from './publication-review.js'
import { restoreVersion } from './native-version-restore.js'
import { currentVersionOrder } from './version-order.js'
import { notifyDocumentChange } from './version-events.js'
import { releasedPublishedPage } from './project-body-projection.js'
import { createHash } from 'node:crypto'
import { createPageInTransaction } from './native-page-create.js'
import type { MarkdownProjection } from './markdown-projection.js'
import { lockKnowledgeTreeMoves, nextKnowledgeSiblingPosition } from './native-tree-lock.js'
import { Prisma, type PrismaClient } from '@prisma/client'
import { KnowledgeConflictError, KnowledgePublicationConflictError } from './errors.js'
import { mapPage, mapVersion, pageInclude, versionInclude } from './native-mappers.js'
import { enrichKnowledgePageRecords } from './native-list-enrichment.js'
import { listNativeRecentPages } from './native-recent-pages.js'
import { listNativePageSummaries } from './native-page-summaries.js'
import { nativePageIdsWithUnreadableVersions } from './native-version-disclosure.js'
import { searchNativePages } from './native-search.js'
import { searchNativePagesHybrid } from './native-search-hybrid.js'
import {
  addFileVersion,
  createPage,
  fetchPage,
  getMutablePage,
  indexVersionChunks,
  updatePage,
  updatePageInTransaction,
  type NativeKnowledgeProviderOptions,
} from './native-version-writer.js'

import { migrateAgentCoreDocuments, updateAgentCoreDocuments } from './agent-core-migration.js'
import { coreDocumentFilename } from './agent-core-contract.js'
import { archivePage, restoreArchivedPage, type RestoreArchivedPageOptions } from './native-page-archive.js'
export { archivablePageIds } from './native-page-archive.js'
import {
  archiveSpace,
  createSpace,
  getSpace,
  listSpaces,
  updateSpace,
} from './native-space-operations.js'
import { KnowledgePageRevisionConflictError } from './types.js'
import { recordKnowledgeChange, SYSTEM_KNOWLEDGE_CHANGE_ACTOR } from './change-journal.js'
import type {
  KnowledgePageTreeNode,
  KnowledgeProvider,
  CreatePageInput,
  KnowledgePageRecord,
  ListPagesInput,
  MovePageInput,
  PublishPageInput,
} from './types.js'

export type {
  KnowledgePagePublishedEvent,
  KnowledgeVersionCreatedEvent,
  KnowledgeVersionIndexedEvent,
  NativeKnowledgeProviderOptions,
} from './version-events.js'

const nativeCapabilities = {
  canWrite: true,
  canIncrementalSync: false,
  supportsNativeSearch: true,
  supportsServerSideACL: true,
  supportsVersionHistory: true,
  supportsHierarchicalPages: true,
  supportsDeterministicSearch: true,
} as const

const assertMoveDoesNotCycle = async (
  tx: Prisma.TransactionClient,
  organizationId: string,
  pageId: string,
  parentPageId: string | null | undefined,
): Promise<boolean> => {
  let nextParentId = parentPageId ?? null
  while (nextParentId) {
    if (nextParentId === pageId) return false
    const parent = await tx.knowledgePage.findFirst({
      where: { id: nextParentId, organizationId },
      select: { parentPageId: true },
    })
    nextParentId = parent?.parentPageId ?? null
  }
  return true
}

const listPages = async (
  prisma: PrismaClient,
  input: ListPagesInput,
): Promise<KnowledgePageTreeNode[]> => {
  const pages = await prisma.knowledgePage.findMany({
    where: {
      organizationId: input.organizationId,
      spaceId: input.spaceId,
      deletedAt: null,
      ...(input.includeArchived ? {} : { status: { not: 'archived' as const } }),
    },
    include: pageInclude,
    orderBy: [{ parentPageId: 'asc' }, { position: 'asc' }, { title: 'asc' }],
  })
  const childrenByParent = new Map<string | null, string[]>()
  for (const page of pages) {
    const key = page.parentPageId ?? null
    childrenByParent.set(key, [...(childrenByParent.get(key) ?? []), page.id])
  }
  const nodes = pages.map((page) => {
    const record = mapPage(page)
    // Space tree views never render the body. Fetch it on demand when a page
    // is opened so listing a large space does not retain every document body.
    const latest = record.latestVersion
    return {
      ...record,
      latestVersion: latest ? {
        ...latest,
        // This is the exact hashJsonValue(string) receipt used by the worker.
        // Compute it before omitting a legacy body from the tree response.
        bodyIntegrityHash: latest.sourceContentHash ? undefined
          : createHash('sha256').update(JSON.stringify(latest.body)).digest('hex'),
        body: null,
      } : null,
      childPageIds: childrenByParent.get(page.id) ?? [],
    }
  })
  // The Finder's row fields (size, mime, share count, indexing state) in a fixed
  // handful of grouped queries — never one per row.
  return enrichKnowledgePageRecords(prisma, nodes)
}

const movePage = async (
  prisma: PrismaClient,
  input: MovePageInput,
) => prisma.$transaction((tx) => movePageInTransaction(tx, input))

/**
 * `movePage` inside a caller's transaction, so a folder-sync move and its
 * operation receipt commit together. Lock order is the writer's own — the
 * page, then the space's tree lock, then the journal last — so the caller
 * takes no tree lock before it and no lock after it.
 */
export const movePageInTransaction = async (
  tx: Prisma.TransactionClient,
  input: MovePageInput,
) => {
  const page = await getMutablePage(tx, input.organizationId, input.pageId)
  if (!page) return null
  if (page.coreDocumentFor) {
    throw new KnowledgeConflictError(
      `Required agent instructions must remain at the top level as ${coreDocumentFilename(page.coreDocumentFor.role)}`,
    )
  }
  // Serialize moves per space so cycle checks and the revision CAS observe
  // one stable tree while this transaction changes the parent relationship.
  await lockKnowledgeTreeMoves(tx, page.spaceId)
  if (input.expectedRevision !== undefined && page.revision !== input.expectedRevision) {
    throw new KnowledgePageRevisionConflictError(page.revision)
  }
  if (input.position === undefined && page.parentPageId === (input.parentPageId ?? null)) {
    return fetchPage(tx, input.organizationId, input.pageId)
  }
  const validMove = await assertMoveDoesNotCycle(
    tx,
    input.organizationId,
    input.pageId,
    input.parentPageId,
  )
  if (!validMove) throw new KnowledgeConflictError('Cannot move a page below itself')
  if (input.parentPageId) {
    const parent = await tx.knowledgePage.findFirst({
      where: {
        id: input.parentPageId,
        organizationId: input.organizationId,
        spaceId: page.spaceId,
        deletedAt: null,
        status: { not: 'archived' },
        kind: 'folder',
      },
      select: { id: true },
    })
    if (!parent) return null
  }
  const moved = await tx.knowledgePage.updateMany({
    where: {
      id: input.pageId,
      organizationId: input.organizationId,
      ...(input.expectedRevision !== undefined ? { revision: input.expectedRevision } : {}),
    },
    data: {
      parentPageId: input.parentPageId ?? null,
      position: input.position ?? await nextKnowledgeSiblingPosition(tx, page.spaceId, input.parentPageId, page.id),
      revision: { increment: 1 },
    },
  })
  if (moved.count === 0 && input.expectedRevision !== undefined) {
    const current = await getMutablePage(tx, input.organizationId, input.pageId)
    if (!current) return null
    throw new KnowledgePageRevisionConflictError(current.revision)
  }
  await recordKnowledgeChange(tx, {
    organizationId: input.organizationId, spaceId: page.spaceId, kind: 'page_moved', pageId: input.pageId,
    revision: page.revision + 1, parentPageId: input.parentPageId ?? null, title: page.title,
    actor: input.actor ?? SYSTEM_KNOWLEDGE_CHANGE_ACTOR,
  })
  return fetchPage(tx, input.organizationId, input.pageId)
}

const publishPage = async (
  prisma: PrismaClient,
  options: NativeKnowledgeProviderOptions,
  input: PublishPageInput,
) =>
  prisma.$transaction(async (tx) => {

    const page = await getMutablePage(tx, input.organizationId, input.pageId)
    if (!page) return null
    if (input.expectedSpaceId !== undefined && page.spaceId !== input.expectedSpaceId) {
      // The caller's authority does not follow the page into another space.
      throw new KnowledgeConflictError('The document moved. Check access before publishing.')
    }
    if (input.expectedRevision !== undefined && page.revision !== input.expectedRevision) {
      throw new KnowledgePageRevisionConflictError(page.revision)
    }
    // A folder has nothing to publish: it is created `published` because it has
    // no draft state, and it owns no version to point at. Refusing loudly
    // rather than returning null keeps a caller from reading "not found".
    if (page.kind === 'folder') {
      throw new KnowledgeConflictError('A folder page has nothing to publish')
    }
    const latest = await tx.knowledgePageVersion.findFirst({
      where: { pageId: input.pageId },
      orderBy: currentVersionOrder,
    })
    if (!latest) return null
    if ((input.expectedVersionId !== undefined && latest.id !== input.expectedVersionId)
      || (input.expectedDraftRevision !== undefined && (latest.draftRevision ?? 0) !== input.expectedDraftRevision)
      || (input.expectedVersionId !== undefined && input.expectedRevision === undefined
        && input.expectedDraftRevision === undefined && (latest.draftRevision ?? 0) > 0
        && latest.id !== page.publishedVersionId)) {
      const { publishedVersionId } = page
      let publication: KnowledgePublicationConflictError['publication'] = 'not_current'
      if (publishedVersionId === input.expectedVersionId) {
        publication = 'current'
      } else if (publishedVersionId && input.expectedVersionId !== undefined) {
        // A draft can be newer than both versions. Compare only the saved
        // version and the current publication while the page is locked.
        const pair = await tx.knowledgePageVersion.findMany({
          where: { pageId: page.id, id: { in: [input.expectedVersionId, publishedVersionId] } },
          select: { id: true },
          orderBy: currentVersionOrder,
        })
        if (pair.length === 2 && pair[0]?.id === publishedVersionId) publication = 'newer'
      }
      throw new KnowledgePublicationConflictError(
        'The draft changed since you reviewed it. Review the current draft before publishing.', publication,
      )
    }
    await indexVersionChunks(tx, options, page, latest)
    const wasAlreadyPublished = page.status === 'published' && page.publishedVersionId === latest.id
    await tx.knowledgePage.update({
      where: { id: input.pageId },
      // Publishing seals: a later autosave starts a new draft above it. A
      // publication moves the revision; re-sealing the published version does not.
      data: {
        openVersionId: null, publishedVersionId: latest.id, status: 'published',
        ...(wasAlreadyPublished ? {} : { revision: { increment: 1 } }),
      },
    })
    if (!wasAlreadyPublished && options.onPagePublished) {
      await options.onPagePublished(tx, {
        actorUserId: input.actorUserId ?? null,
        organizationId: input.organizationId,
        pageId: page.id,
        projectId: page.projectId,
        spaceId: page.spaceId,
        versionId: latest.id,
      })
    }
    // Re-publishing the published version changes nothing a reader sees.
    if (!wasAlreadyPublished) {
      await invalidateKnowledgePublication(tx, page)
      await recordKnowledgeChange(tx, {
        organizationId: input.organizationId, spaceId: page.spaceId, kind: 'page_published', pageId: page.id,
        versionId: latest.id, revision: page.revision + 1, parentPageId: page.parentPageId, title: page.title,
        actor: input.actorUserId ? { type: 'user', id: input.actorUserId } : SYSTEM_KNOWLEDGE_CHANGE_ACTOR,
      })
    }
    return fetchPage(tx, input.organizationId, input.pageId)
  })

export type NativeKnowledgeProvider = KnowledgeProvider & {
  createPageInTransaction: (tx: Prisma.TransactionClient, input: CreatePageInput,
    preparedMarkdown?: MarkdownProjection | null) => Promise<KnowledgePageRecord>
  getPageInTransaction: (tx: Prisma.TransactionClient, organizationId: string,
    pageId: string) => Promise<KnowledgePageRecord | null>
  listVersionsInTransaction: (tx: Prisma.TransactionClient, organizationId: string,
    pageId: string) => ReturnType<KnowledgeProvider['listVersions']>
  updatePageInTransaction: (tx: Prisma.TransactionClient, pageId: string,
    input: Parameters<KnowledgeProvider['updatePage']>[1]) => Promise<KnowledgePageRecord | null>
  /** Undo one archive operation (`native-page-archive.ts`). */
  restoreArchivedPage: (
    organizationId: string, pageId: string, options: RestoreArchivedPageOptions,
  ) => Promise<KnowledgePageRecord | null>
}

export const supportsKnowledgeCreationReceipts = (provider: KnowledgeProvider): provider is NativeKnowledgeProvider =>
  'createPageInTransaction' in provider && typeof provider.createPageInTransaction === 'function'

const listVersions = async (
  client: Prisma.TransactionClient, organizationId: string, pageId: string, versionId?: string,
) => {
  if (versionId !== undefined && !/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/iu.test(versionId)) return []
  const versions = await client.knowledgePageVersion.findMany({
    where: { pageId, ...(versionId === undefined ? { supersededDraft: false } : { id: versionId }),
      page: { organizationId, deletedAt: null } },
    orderBy: currentVersionOrder,
    include: versionInclude,
  })
  return versions
    .map((version) => mapVersion(version))
    .filter((version): version is NonNullable<typeof version> => version !== null)
}

export const createNativeKnowledgeProvider = (
  prisma: PrismaClient,
  options: NativeKnowledgeProviderOptions = {},
): NativeKnowledgeProvider => ({
  capabilities: nativeCapabilities,
  id: 'native:first-party',
  kind: 'first_party',
  releasedPublishedPage: (page, viewer) => releasedPublishedPage(prisma, page, viewer),
  addFileVersion: (input) => addFileVersion(prisma, options, input),
  archivePage: (organizationId, pageId, archiveOptions) =>
    archivePage(prisma, organizationId, pageId, archiveOptions),
  archiveSpace: (organizationId, spaceId, spaceOptions) => archiveSpace(prisma, organizationId, spaceId, spaceOptions),
  createPage: (input) => createPage(prisma, options, input),
  createPageInTransaction: (tx, input, preparedMarkdown) =>
    createPageInTransaction(tx, options, input, preparedMarkdown),
  createSpace: (input) => createSpace(prisma, input),
  getPage: fetchPage.bind(null, prisma),
  getPageInTransaction: fetchPage,
  getSpace: (organizationId, spaceId) => getSpace(prisma, organizationId, spaceId),
  listPages: (input) => listPages(prisma, input),
  listPageSummaries: (input) => listNativePageSummaries(prisma, input),
  pageIdsWithUnreadableVersions: (organizationId, pageIds, viewer) =>
    nativePageIdsWithUnreadableVersions(prisma, organizationId, pageIds, viewer),
  migrateAgentCoreDocuments: (input) => migrateAgentCoreDocuments(prisma, options, input),
  updateAgentCoreDocuments: (input) => updateAgentCoreDocuments(prisma, options, input),
  listRecentPages: (input) => listNativeRecentPages(prisma, input),
  listSpaces: (input) => listSpaces(prisma, input),
  listVersions: (organizationId, pageId, versionId) => listVersions(prisma, organizationId, pageId, versionId),
  listVersionsInTransaction: listVersions,
  movePage: (input) => movePage(prisma, input),
  publishPage: (input) => publishPage(prisma, options, input),
  restoreVersion: (input) => restoreVersion(prisma, options, input).then(page => notifyDocumentChange(page, options)),
  restoreArchivedPage: (organizationId, pageId, restoreOptions) =>
    restoreArchivedPage(prisma, organizationId, pageId, restoreOptions),
  searchPages: (input) => searchNativePages(prisma, input),
  searchPagesHybrid: (input) => searchNativePagesHybrid(prisma, input),
  updatePage: (pageId, input) => updatePage(prisma, options, pageId, input)
    .then(page => notifyDocumentChange(page, options)),
  updatePageInTransaction: (tx, pageId, input) => updatePageInTransaction(tx, options, pageId, input),
  updateSpace: (organizationId, spaceId, input, spaceOptions) =>
    updateSpace(prisma, organizationId, spaceId, input, spaceOptions),
})

export const buildNativeSourceRef = (pageId: string, versionId: string | null): string =>
  versionId ? `kb://first-party/pages/${pageId}/versions/${versionId}` : `kb://first-party/pages/${pageId}`

export const buildSpaceSourceRef = (spaceId: string): string =>
  `kb://first-party/spaces/${spaceId}`
