import assert from 'node:assert/strict'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import { createNativeKnowledgeProvider, KnowledgeConflictError } from '../src/index.js'
import { deploymentPageTransaction, now, organizationId, pageId, pageRow, projectId,
  spaceId, versionConflictError, type QueryArgs } from './provider-fixture.js'

test('native update retries append-only version creation after a version-number race', async () => {
  const createAttempts: number[] = []
  const rawChunkIndexCalls: unknown[] = []
  let transactionCount = 0
  const prisma = {
    $transaction: async <T>(callback: (client: unknown) => Promise<T>) => {
      transactionCount += 1
      const latestVersionNumber = transactionCount === 1 ? 1 : 2
      const tx = {
        knowledgePage: {
          findFirst: async (args: QueryArgs) =>
            args.include
              ? pageRow({ latestVersionNumber: createAttempts.at(-1) ?? latestVersionNumber })
              : { id: pageId, projectId, spaceId, status: 'published', kind: 'document',
                publishedVersionId: `version-${latestVersionNumber}` },
          updateMany: async () => ({ count: 1 }),
        },
        knowledgePageVersion: {
          findFirst: async () => ({ id: `version-${latestVersionNumber}`, versionNumber: latestVersionNumber }),
          create: async (args: QueryArgs) => {
            const versionNumber = args.data?.['versionNumber']
            assert.equal(typeof versionNumber, 'number')
            assert.equal(args.data?.['createdAt'], now)
            createAttempts.push(versionNumber as number)
            if (createAttempts.length === 1) throw versionConflictError()
            return {
              id: `version-${versionNumber}`,
              pageId,
              versionNumber,
              body: args.data?.['body'] ?? null,
              bodyRef: args.data?.['bodyRef'] ?? null,
              authorType: args.data?.['authorType'] ?? 'user',
              authorId: args.data?.['authorId'] ?? 'user-1',
              changeComment: args.data?.['changeComment'] ?? null,
              createdAt: now,
            }
          },
        },
        $executeRaw: async (query: unknown) => {
          rawChunkIndexCalls.push(query)
          return 0
        },
        // Chunk existence probe (replaceKnowledgePageVersionChunks) — no
        // pre-existing chunks, so the insert path runs.
        $queryRaw: async () => [],
        // Writing chunks also triggers wikilink maintenance
        // (replaceKnowledgePageLinks), which always deletes the page's
        // existing link rows first; the updated body here carries no anchors
        // so nothing further is queried.
        knowledgePageLink: {
          deleteMany: async () => ({ count: 0 }),
        },
      }
      return callback(deploymentPageTransaction(tx))
    },
  } as unknown as PrismaClient
  const provider = createNativeKnowledgeProvider(prisma)

  const updated = await provider.updatePage(pageId, {
    organizationId,
    authorId: 'user-1',
    authorType: 'user',
    body: '# Updated',
  })

  assert.equal(updated?.latestVersion?.versionNumber, 3)
  assert.deepEqual(createAttempts, [2, 3])
  assert.equal(transactionCount, 2)
  // One raw call: the chunk INSERT. (The former DELETE was replaced by the
  // idempotent existence probe, which goes through $queryRaw instead.)
  assert.equal(rawChunkIndexCalls.length, 1)
})

test('native createPage persists the taskId envelope column and returns it on the mapped record', async () => {
  const createCalls: Array<Record<string, unknown>> = []
  const taskId = '00000000-0000-4000-8000-000000000050'
  const tx = {
    knowledgeSpace: {
      findFirst: async () => ({
        id: spaceId,
        organizationId,
        projectId,
        ownerAgent: null,
        project: { channelRoot: true },
        teamId: null,
        channelId: null,
        threadId: null,
        userId: null,
        visibility: 'project',
        sensitivityTier: 'normal',
        privateToAgentId: null,
        deletedAt: null,
      }),
    },
    knowledgePage: {
      aggregate: async () => ({ _max: { position: null } }),
      create: async (args: QueryArgs) => {
        createCalls.push(args.data ?? {})
        return { id: pageId, projectId }
      },
      findFirst: async (args: QueryArgs) => (args.include ? pageRow({ taskId }) : null),
    },
    knowledgePageVersion: {
      create: async () => ({
        id: 'version-1',
        pageId,
        versionNumber: 1,
        body: null,
        bodyRef: null,
        attachmentId: null,
        authorType: 'user',
        authorId: 'user-1',
        changeComment: null,
        createdAt: now,
      }),
    },
    task: { findFirst: async () => ({ id: taskId }) },
    $executeRaw: async () => 0,
    $queryRaw: async () => [],
  }
  const prisma = {
    $transaction: async <T>(callback: (client: typeof tx) => Promise<T>) => callback(deploymentPageTransaction(tx)),
  } as unknown as PrismaClient
  const provider = createNativeKnowledgeProvider(prisma)

  const created = await provider.createPage({
    organizationId,
    projectId,
    spaceId,
    title: 'Runbook',
    authorId: 'user-1',
    authorType: 'user',
    createdBy: 'user-1',
    taskId,
  })

  assert.equal(createCalls[0]?.['taskId'], taskId)
  assert.equal(created.taskId, taskId)
})

test('native createPage defaults taskId to null when not supplied', async () => {
  const createCalls: Array<Record<string, unknown>> = []
  const tx = {
    knowledgeSpace: {
      findFirst: async () => ({
        id: spaceId,
        organizationId,
        projectId,
        ownerAgent: null,
        project: { channelRoot: true },
        teamId: null,
        channelId: null,
        threadId: null,
        userId: null,
        visibility: 'project',
        sensitivityTier: 'normal',
        privateToAgentId: null,
        deletedAt: null,
      }),
    },
    knowledgePage: {
      aggregate: async () => ({ _max: { position: null } }),
      create: async (args: QueryArgs) => {
        createCalls.push(args.data ?? {})
        return { id: pageId, projectId }
      },
      findFirst: async (args: QueryArgs) => (args.include ? pageRow() : null),
    },
    knowledgePageVersion: {
      create: async () => ({
        id: 'version-1',
        pageId,
        versionNumber: 1,
        body: null,
        bodyRef: null,
        attachmentId: null,
        authorType: 'user',
        authorId: 'user-1',
        changeComment: null,
        createdAt: now,
      }),
    },
    $executeRaw: async () => 0,
    $queryRaw: async () => [],
  }
  const prisma = {
    $transaction: async <T>(callback: (client: typeof tx) => Promise<T>) => callback(deploymentPageTransaction(tx)),
  } as unknown as PrismaClient
  const provider = createNativeKnowledgeProvider(prisma)

  const created = await provider.createPage({
    organizationId,
    projectId,
    spaceId,
    title: 'Runbook',
    authorId: 'user-1',
    authorType: 'user',
    createdBy: 'user-1',
  })

  assert.equal(createCalls[0]?.['taskId'], null)
  assert.equal(created.taskId, null)
})

test('native createPage refuses a ticket outside the destination space project', async () => {
  const createCalls: Array<Record<string, unknown>> = []
  const tx = {
    knowledgeSpace: {
      findFirst: async () => ({
        id: spaceId,
        organizationId,
        projectId,
        ownerAgent: null,
        project: { channelRoot: true },
        teamId: null,
        channelId: null,
        threadId: null,
        userId: null,
        visibility: 'project',
        sensitivityTier: 'normal',
        privateToAgentId: null,
        deletedAt: null,
      }),
    },
    task: { findFirst: async () => null },
    knowledgePage: {
      aggregate: async () => ({ _max: { position: null } }),
      create: async (args: QueryArgs) => {
        createCalls.push(args.data ?? {})
        return { id: pageId }
      },
      findFirst: async (args: QueryArgs) => (args.include ? pageRow() : null),
    },
  }
  const prisma = {
    $transaction: async <T>(callback: (client: typeof tx) => Promise<T>) => callback(deploymentPageTransaction(tx)),
  } as unknown as PrismaClient
  const provider = createNativeKnowledgeProvider(prisma)

  await assert.rejects(
    provider.createPage({
      organizationId,
      projectId,
      spaceId,
      title: 'Runbook',
      authorId: 'user-1',
      authorType: 'user',
      createdBy: 'user-1',
      taskId: 'foreign-task',
    }),
    (error: unknown) => error instanceof KnowledgeConflictError,
  )
  assert.equal(createCalls.length, 0)
})
