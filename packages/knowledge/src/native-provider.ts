import { releasedPublishedPage } from './project-body-projection.js'
import { notifyPackageChange } from './version-events.js'
import { createHash } from 'node:crypto'
import { createPageInTransaction } from './native-page-create.js'
import { lockKnowledgeTreeMoves, nextKnowledgeSiblingPosition } from './native-tree-lock.js'
import { Prisma, type PrismaClient } from '@prisma/client'
import { KnowledgeConflictError } from './errors.js'
import { collectTransferSubtree } from './transfer/collect.js'
import { mapPage, mapVersion, pageInclude, versionInclude } from './native-mappers.js'
import { enrichKnowledgePageRecords } from './native-list-enrichment.js'
import { listNativeRecentPages } from './native-recent-pages.js'
import { listNativePageSummaries } from './native-page-summaries.js'
import { searchNativePages } from './native-search.js'
import { searchNativePagesHybrid } from './native-search-hybrid.js'
import {
  addFileVersion,
  createPage,
  fetchPage,
  getMutablePage,
  indexVersionChunks,
  restoreVersion,
  updatePage,
  type NativeKnowledgeProviderOptions,
} from './native-version-writer.js'

import { migrateAgentCoreDocuments, updateAgentCoreDocuments } from './agent-core-migration.js'
import { coreDocumentFilename } from './agent-core-contract.js'
import {
  archiveSpace,
  createSpace,
  getSpace,
  listSpaces,
  updateSpace,
} from './native-space-operations.js'
import { KnowledgePageRevisionConflictError } from './types.js'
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

const archivePage = async (
  prisma: PrismaClient,
  organizationId: string,
  pageId: string,
) => {
  const core = await prisma.agentCoreDocument.findUnique({
    where: { pageId }, select: { role: true },
  })
  if (core) {
    throw new KnowledgeConflictError(
      `Required agent instructions cannot be archived; edit ${coreDocumentFilename(core.role)} instead`,
    )
  }
  // A folder takes everything inside it along: archiving the folder row alone
  // left its documents live under a parent nobody could open — still found by
  // search, Latest and the agents' tools, and still holding storage.
  const pageIds = await archivablePageIds(prisma, organizationId, pageId)
  await prisma.knowledgePage.updateMany({
    where: { id: { in: pageIds }, organizationId, deletedAt: null },
    data: { status: 'archived' },
  })
  return fetchPage(prisma, organizationId, pageId)
}

/**
 * The page and every live page under it — what one Delete archives and whose
 * stored files it purges. Required agent instructions are top-level by
 * contract, so one found inside the subtree is refused like the page itself.
 */
export const archivablePageIds = async (
  prisma: PrismaClient,
  organizationId: string,
  pageId: string,
): Promise<string[]> => {
  const subtree = await collectTransferSubtree(prisma, { organizationId, pageIds: [pageId] })
  const pageIds = subtree.length > 0 ? subtree.map((node) => node.id) : [pageId]
  const core = await prisma.agentCoreDocument.findFirst({
    where: { pageId: { in: pageIds } }, select: { role: true },
  })
  if (core) {
    throw new KnowledgeConflictError(
      `Required agent instructions cannot be archived; edit ${coreDocumentFilename(core.role)} instead`,
    )
  }
  return pageIds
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
) =>
  prisma.$transaction(async (tx) => {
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
    return fetchPage(tx, input.organizationId, input.pageId)
  })

const publishPage = async (
  prisma: PrismaClient,
  options: NativeKnowledgeProviderOptions,
  input: PublishPageInput,
) =>
  prisma.$transaction(async (tx) => {

    const page = await getMutablePage(tx, input.organizationId, input.pageId)
    if (!page) return null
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
      orderBy: { versionNumber: 'desc' },
    })
    if (!latest) return null
    if (input.expectedVersionId !== undefined && latest.id !== input.expectedVersionId) {
      throw new KnowledgeConflictError('The draft changed since you reviewed it. Review the current draft before publishing.')
    }
    await indexVersionChunks(tx, options, page, latest)
    const wasAlreadyPublished = page.status === 'published' && page.publishedVersionId === latest.id
    await tx.knowledgePage.update({
      where: { id: input.pageId },
      // Publishing seals: a later autosave starts a new draft above it.
      data: { openVersionId: null, publishedVersionId: latest.id, status: 'published' },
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
    return fetchPage(tx, input.organizationId, input.pageId)
  })

export type NativeKnowledgeProvider = KnowledgeProvider & {
  createPageInTransaction: (tx: Prisma.TransactionClient, input: CreatePageInput) => Promise<KnowledgePageRecord>
}

export const supportsKnowledgeCreationReceipts = (provider: KnowledgeProvider): provider is NativeKnowledgeProvider =>
  'createPageInTransaction' in provider && typeof provider.createPageInTransaction === 'function'

export const createNativeKnowledgeProvider = (
  prisma: PrismaClient,
  options: NativeKnowledgeProviderOptions = {},
): NativeKnowledgeProvider => ({
  capabilities: nativeCapabilities,
  id: 'native:first-party',
  kind: 'first_party',
  releasedPublishedPage: (page, viewer) => releasedPublishedPage(prisma, page, viewer),
  addFileVersion: (input) => addFileVersion(prisma, options, input),
  archivePage: (organizationId, pageId) => archivePage(prisma, organizationId, pageId),
  archiveSpace: (organizationId, spaceId) => archiveSpace(prisma, organizationId, spaceId),
  createPage: (input) => createPage(prisma, options, input),
  createPageInTransaction: (tx, input) => createPageInTransaction(tx, options, input),
  createSpace: (input) => createSpace(prisma, input),
  getPage: fetchPage.bind(null, prisma),
  getSpace: (organizationId, spaceId) => getSpace(prisma, organizationId, spaceId),
  listPages: (input) => listPages(prisma, input),
  listPageSummaries: (input) => listNativePageSummaries(prisma, input),
  migrateAgentCoreDocuments: (input) => migrateAgentCoreDocuments(prisma, options, input),
  updateAgentCoreDocuments: (input) => updateAgentCoreDocuments(prisma, options, input),
  listRecentPages: (input) => listNativeRecentPages(prisma, input),
  listSpaces: (input) => listSpaces(prisma, input),
  listVersions: async (organizationId, pageId) => {
    const page = await prisma.knowledgePage.findFirst({
      where: { id: pageId, organizationId, deletedAt: null },
      select: { id: true },
    })
    if (!page) return []
    const versions = await prisma.knowledgePageVersion.findMany({
      where: { pageId },
      orderBy: { versionNumber: 'desc' },
      include: versionInclude,
    })
    return versions
      .map((version) => mapVersion(version))
      .filter((version): version is NonNullable<typeof version> => version !== null)
  },
  movePage: (input) => movePage(prisma, input),
  publishPage: (input) => publishPage(prisma, options, input),
  restoreVersion: (input) => restoreVersion(prisma, options, input).then(page => notifyPackageChange(page, options)),
  searchPages: (input) => searchNativePages(prisma, input),
  searchPagesHybrid: (input) => searchNativePagesHybrid(prisma, input),
  updatePage: (pageId, input) => updatePage(prisma, options, pageId, input)
    .then(page => notifyPackageChange(page, options)),
  updateSpace: (organizationId, spaceId, input) => updateSpace(prisma, organizationId, spaceId, input),
})

export const buildNativeSourceRef = (pageId: string, versionId: string | null): string =>
  versionId ? `kb://first-party/pages/${pageId}/versions/${versionId}` : `kb://first-party/pages/${pageId}`

export const buildSpaceSourceRef = (spaceId: string): string =>
  `kb://first-party/spaces/${spaceId}`
