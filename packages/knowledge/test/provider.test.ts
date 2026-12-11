import assert from 'node:assert/strict'
import test from 'node:test'

import type { PrismaClient } from '@prisma/client'
import {
  buildNativeSourceRef,
  buildSpaceSourceRef,
  createNativeKnowledgeProvider,
  KnowledgeConflictError,
} from '../src/index.js'
import {
  KNOWLEDGE_PAGE_CHUNK_SCOPED_CONTENT_MAPPING,
  KNOWLEDGE_PAGE_SCOPED_CONTENT_MAPPING,
  KNOWLEDGE_SPACE_SCOPED_CONTENT_MAPPING,
} from '../src/scoped-mappings.js'

import { deploymentPageTransaction, now, organizationId, otherOrganizationId, pageId,
  pageRow, parentPageId, projectId, scopedColumns, spaceId, type QueryArgs } from './provider-fixture.js'

test('native provider declares governed first-party capabilities', () => {
  const provider = createNativeKnowledgeProvider({} as PrismaClient)

  assert.equal(provider.kind, 'first_party')
  assert.deepEqual(provider.capabilities, {
    canWrite: true,
    canIncrementalSync: false,
    supportsNativeSearch: true,
    supportsServerSideACL: true,
    supportsVersionHistory: true,
    supportsHierarchicalPages: true,
    supportsDeterministicSearch: true,
  })
})

test('knowledge models satisfy the shared scoped-content contract', () => {
  assert.deepEqual(KNOWLEDGE_SPACE_SCOPED_CONTENT_MAPPING.columns, scopedColumns)
  assert.deepEqual(KNOWLEDGE_PAGE_SCOPED_CONTENT_MAPPING.columns, scopedColumns)
  assert.deepEqual(KNOWLEDGE_PAGE_CHUNK_SCOPED_CONTENT_MAPPING.columns, scopedColumns)
  assert.equal(KNOWLEDGE_SPACE_SCOPED_CONTENT_MAPPING.deletedAtColumn, 'deleted_at')
  assert.equal(KNOWLEDGE_PAGE_SCOPED_CONTENT_MAPPING.deletedAtColumn, 'deleted_at')
  assert.equal(KNOWLEDGE_PAGE_CHUNK_SCOPED_CONTENT_MAPPING.tableName, 'knowledge_page_chunks')
})

test('native source refs are stable and version-addressable', () => {
  assert.equal(
    buildNativeSourceRef('page-1', 'version-2'),
    'kb://first-party/pages/page-1/versions/version-2',
  )
  assert.equal(buildNativeSourceRef('page-1', null), 'kb://first-party/pages/page-1')
  assert.equal(buildSpaceSourceRef('space-1'), 'kb://first-party/spaces/space-1')
})

test('native provider rejects publishing archived pages', async () => {
  const tx = {
    $executeRaw: async () => 0,
    knowledgePage: {
      findFirst: async () => ({ id: pageId, spaceId, status: 'archived' }),
    },
  }
  const prisma = {
    $transaction: async <T>(callback: (client: typeof tx) => Promise<T>) => callback(deploymentPageTransaction(tx)),
  } as unknown as PrismaClient
  const provider = createNativeKnowledgeProvider(prisma)

  await assert.rejects(
    provider.publishPage({ organizationId, pageId }),
    (error) =>
      error instanceof KnowledgeConflictError &&
      error.message === 'Archived pages are read-only',
  )
})

test('native provider refuses to archive a required agent instruction', async () => {
  let pageUpdates = 0
  const prisma = {
    agentCoreDocument: {
      findUnique: async () => ({ role: 'identity' }),
    },
    knowledgePage: {
      updateMany: async () => {
        pageUpdates += 1
        return { count: 1 }
      },
    },
  } as unknown as PrismaClient
  const provider = createNativeKnowledgeProvider(prisma)

  await assert.rejects(
    provider.archivePage(organizationId, pageId),
    (error) => error instanceof KnowledgeConflictError
      && error.message === 'Required agent instructions cannot be archived; edit AGENTS.md instead',
  )
  assert.equal(pageUpdates, 0)
})

test('native provider keeps required agent instructions at their canonical name and location', async () => {
  const corePage = {
    channelId: null,
    coreDocumentFor: { role: 'identity' as const },
    documentRole: 'identity',
    id: pageId,
    kind: 'file',
    organizationId,
    parentPageId: null,
    privateToAgentId: null,
    projectId,
    publishedVersionId: 'version-1',
    revision: 4,
    sensitivityTier: 'normal',
    spaceId,
    status: 'published',
    taskId: null,
    teamId: null,
    threadId: null,
    title: 'AGENTS.md',
    userId: null,
    visibility: 'private',
  }
  let pageUpdates = 0
  const tx = {
    knowledgePage: {
      findFirst: async () => corePage,
      updateMany: async () => {
        pageUpdates += 1
        return { count: 1 }
      },
    },
  }
  const prisma = {
    $transaction: async <T>(callback: (client: typeof tx) => Promise<T>) => callback(deploymentPageTransaction(tx)),
  } as unknown as PrismaClient
  const provider = createNativeKnowledgeProvider(prisma)

  await assert.rejects(
    provider.movePage({ organizationId, pageId, parentPageId, position: 1 }),
    (error) => error instanceof KnowledgeConflictError
      && error.message === 'Required agent instructions must remain at the top level as AGENTS.md',
  )
  await assert.rejects(
    provider.updatePage(pageId, {
      authorId: 'user-1',
      authorType: 'user',
      organizationId,
      title: 'prompt.md',
    }),
    (error) => error instanceof KnowledgeConflictError
      && error.message === 'Required agent instructions must keep the filename AGENTS.md',
  )
  await assert.rejects(
    provider.updatePage(pageId, {
      authorId: 'user-1',
      authorType: 'user',
      organizationId,
      visibility: 'organization',
    }),
    (error) => error instanceof KnowledgeConflictError
      && error.message === 'Required agent instructions inherit the document home access scope',
  )
  await assert.rejects(
    provider.updatePage(pageId, {
      authorId: 'agent-1',
      authorType: 'agent',
      labels: ['self-authored'],
      organizationId,
    }),
    (error) => error instanceof KnowledgeConflictError
      && error.message === 'Only an authorized person may edit required agent instructions',
  )
  assert.equal(pageUpdates, 0)
})

test('native provider rejects a body-only revision for a file node', async () => {
  const tx = {
    knowledgePage: {
      findFirst: async () => ({
        id: pageId,
        kind: 'file',
        revision: 0,
        status: 'draft',
      }),
    },
  }
  const prisma = {
    $transaction: async <T>(callback: (client: typeof tx) => Promise<T>) => callback(deploymentPageTransaction(tx)),
  } as unknown as PrismaClient
  const provider = createNativeKnowledgeProvider(prisma)

  await assert.rejects(
    provider.updatePage(pageId, {
      authorId: 'user-1',
      authorType: 'user',
      body: '# Competing body',
      organizationId,
    }),
    (error) => error instanceof KnowledgeConflictError
      && error.message === 'File versions must be created from their attachment bytes',
  )
})

test('native provider rejects a file version whose downloaded base is stale', async () => {
  const tx = {
    knowledgePage: {
      findFirst: async () => ({ id: pageId, kind: 'file', status: 'draft' }),
    },
    knowledgePageVersion: {
      findFirst: async () => ({ id: 'newer-version' }),
    },
  }
  const prisma = {
    attachment: {
      findUnique: async () => ({ filename: 'notes.txt', mime: 'text/plain', organizationId }),
    },
    $transaction: async <T>(callback: (client: typeof tx) => Promise<T>) => callback(deploymentPageTransaction(tx)),
  } as unknown as PrismaClient
  const provider = createNativeKnowledgeProvider(prisma)

  await assert.rejects(
    provider.addFileVersion({
      attachmentId: 'attachment-1',
      authorId: 'user-1',
      authorType: 'user',
      expectedLatestVersionId: 'opened-version',
      organizationId,
      pageId,
    }),
    (error) => error instanceof KnowledgeConflictError
      && error.message === 'The file changed after this editor opened',
  )
})

test('native search re-fetch remains scoped to active pages in the caller organization', async () => {
  const findManyCalls: QueryArgs[] = []
  const prisma = {
    // The query says whether every version is readable (no viewer: all are).
    $queryRaw: async () => [
      { id: pageId, snippet: 'visible', updatedAt: now, fullAccess: true },
      { id: parentPageId, snippet: 'archived', updatedAt: now, fullAccess: true },
      { id: '00000000-0000-4000-8000-000000000007', snippet: 'foreign', updatedAt: now, fullAccess: true },
    ],
    knowledgePage: {
      findMany: async (args: QueryArgs) => {
        findManyCalls.push(args)
        return [pageRow({ id: pageId, organizationId, status: 'published' })]
      },
    },
  } as unknown as PrismaClient
  const provider = createNativeKnowledgeProvider(prisma)

  const result = await provider.searchPages({ organizationId, query: 'runbook' })

  assert.deepEqual(result.data.map((hit) => hit.page.id), [pageId])
  assert.deepEqual(findManyCalls[0]?.where, {
    id: { in: [
      pageId,
      parentPageId,
      '00000000-0000-4000-8000-000000000007',
    ] },
    organizationId,
    deletedAt: null,
    status: { not: 'archived' },
  })
  assert.notEqual(findManyCalls[0]?.where?.['organizationId'], otherOrganizationId)
})

test('native move cycle walk is scoped to the caller organization', async () => {
  const findFirstCalls: QueryArgs[] = []
  const tx = {
    $executeRaw: async () => 0,
    knowledgePage: {
      findFirst: async (args: QueryArgs) => {
        findFirstCalls.push(args)
        const where = args.where ?? {}
        if (args.include) return pageRow({ parentPageId })
        if (where['id'] === pageId) return { id: pageId, spaceId, status: 'draft' }
        if (where['id'] === parentPageId && args.select?.['parentPageId']) {
          return { parentPageId: null }
        }
        if (where['id'] === parentPageId) return { id: parentPageId }
        return null
      },
      updateMany: async () => ({ count: 1 }),
    },
  }
  const prisma = {
    $transaction: async <T>(callback: (client: typeof tx) => Promise<T>) => callback(deploymentPageTransaction(tx)),
  } as unknown as PrismaClient
  const provider = createNativeKnowledgeProvider(prisma)

  const moved = await provider.movePage({
    organizationId,
    pageId,
    parentPageId,
    position: 1,
  })

  const cycleLookup = findFirstCalls.find(
    (call) =>
      call.where?.['id'] === parentPageId &&
      call.select?.['parentPageId'] === true,
  )
  assert.equal(moved?.parentPageId, parentPageId)
  assert.deepEqual(cycleLookup?.where, { id: parentPageId, organizationId })
})
