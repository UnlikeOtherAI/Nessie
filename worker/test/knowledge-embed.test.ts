import assert from 'node:assert/strict'
import test from 'node:test'
import type { Prisma, PrismaClient } from '@prisma/client'
import type { ModelClient } from '@nessie/runtime'
import { EMBEDDING_DIMENSIONS } from '@nessie/schemas'
import { executeKnowledgeEmbedJob } from '../src/control/knowledge-embed.js'

// The model name is now whatever the deployment resolved, carried on the
// client, so the job records and matches on it rather than on a constant.
const EMBEDDING_MODEL = 'jina-embeddings-v3'

type SqlLike = { sql: string; values: unknown[] }
type CapturedCall = { sql: string; values: unknown[] }

type PageRow = {
  id: string
  projectId: string
  spaceId?: string
  teamId: string | null
  channelId: string | null
  threadId: string | null
}

const PAGE: PageRow = {
  id: '11111111-1111-1111-1111-111111111111',
  projectId: '22222222-2222-2222-2222-222222222222',
  spaceId: '66666666-6666-6666-6666-666666666666',
  teamId: '33333333-3333-3333-3333-333333333333',
  channelId: null,
  threadId: null,
}

const PAYLOAD = {
  organizationId: '44444444-4444-4444-4444-444444444444',
  origin: {
    actorId: '77777777-7777-4777-8777-777777777777',
    actorType: 'user' as const,
    agentId: '88888888-8888-4888-8888-888888888888',
    requestId: 'knowledge-request-1',
    runId: '99999999-9999-4999-8999-999999999999',
    systemComponent: 'knowledge-indexer',
    teamId: '33333333-3333-3333-3333-333333333333',
    userId: '77777777-7777-4777-8777-777777777777',
  },
  pageId: PAGE.id,
  versionId: '55555555-5555-5555-5555-555555555555',
}

const buildPrismaStub = (opts: {
  page: PageRow | null
  pendingChunks: Array<{ id: string; content: string }>
  executeRawCalls: CapturedCall[]
  queryRawCalls: CapturedCall[]
  spaceTeamId?: string | null
}): PrismaClient =>
  ({
    $transaction: async (run: (tx: Prisma.TransactionClient) => Promise<unknown>) => run({
      $queryRaw: async (query: SqlLike) => query.sql.includes('RETURNING v.embedding_source')
        ? [{ source: 'deployment' }] : [],
      $executeRaw: async () => 1,
    } as unknown as Prisma.TransactionClient),
    knowledgePage: {
      findFirst: async () => opts.page,
    },
    knowledgeSpace: {
      findFirst: async () => opts.spaceTeamId === undefined
        ? null
        : {
          ownerAgent: null,
          project: { channelRoot: false },
          projectId: opts.page?.projectId ?? PAGE.projectId,
        },
    },
    project: {
      findUnique: async () => opts.spaceTeamId === undefined
        ? null
        : { teamId: opts.spaceTeamId, teams: [] },
    },
    $executeRaw: async (query: SqlLike) => {
      opts.executeRawCalls.push({ sql: query.sql, values: query.values })
      return 1
    },
    $queryRaw: async (query: SqlLike) => {
      opts.queryRawCalls.push({ sql: query.sql, values: query.values })
      if (query.sql.includes('SELECT c.id, c.content FROM knowledge_page_chunks')) {
        return opts.pendingChunks
      }
      return []
    },
  }) as unknown as PrismaClient

test('executeKnowledgeEmbedJob rejects missing origin before any provider call', async () => {
  let prismaCalls = 0
  let embedManyCalls = 0
  const prisma = {
    knowledgePage: {
      findFirst: async () => {
        prismaCalls += 1
        return PAGE
      },
    },
  } as unknown as PrismaClient
  const modelClient = {
    embedMany: async () => {
      embedManyCalls += 1
      return []
    },
    embeddingModel: EMBEDDING_MODEL,
  } as unknown as ModelClient
  const invalidPayload = {
    ...PAYLOAD,
    origin: undefined,
  } as unknown as typeof PAYLOAD

  await assert.rejects(
    executeKnowledgeEmbedJob({ modelClient, prisma }, invalidPayload),
  )
  assert.equal(prismaCalls, 0)
  assert.equal(embedManyCalls, 0)
})

test('executeKnowledgeEmbedJob returns early with no writes when the page is missing', async () => {
  const executeRawCalls: CapturedCall[] = []
  const queryRawCalls: CapturedCall[] = []
  const prisma = buildPrismaStub({
    page: null,
    pendingChunks: [],
    executeRawCalls,
    queryRawCalls,
  })

  let embedManyCalls = 0
  const modelClient = {
    embedMany: async () => {
      embedManyCalls += 1
      return []
    },
    embeddingModel: EMBEDDING_MODEL,
  } as unknown as ModelClient

  await executeKnowledgeEmbedJob({ modelClient, prisma }, PAYLOAD)

  assert.equal(embedManyCalls, 0)
  assert.equal(executeRawCalls.length, 0)
  assert.equal(queryRawCalls.length, 0)
})

test('executeKnowledgeEmbedJob makes no model calls when the copy step satisfies every chunk', async () => {
  const executeRawCalls: CapturedCall[] = []
  const queryRawCalls: CapturedCall[] = []
  const prisma = buildPrismaStub({
    page: PAGE,
    pendingChunks: [],
    executeRawCalls,
    queryRawCalls,
  })

  let embedManyCalls = 0
  const modelClient = {
    embedMany: async () => {
      embedManyCalls += 1
      return []
    },
    embeddingModel: EMBEDDING_MODEL,
  } as unknown as ModelClient

  await executeKnowledgeEmbedJob({ modelClient, prisma }, PAYLOAD)

  assert.equal(embedManyCalls, 0)
  // copy step + stale-version delete, no batch UPDATE
  assert.equal(executeRawCalls.length, 2)
  assert.ok(executeRawCalls[0]!.sql.includes('SELECT DISTINCT ON'))
  assert.ok(executeRawCalls[1]!.sql.includes('DELETE FROM knowledge_page_chunks'))
})

test('executeKnowledgeEmbedJob batches embedding calls at 64 chunks and cleans up stale versions', async () => {
  const pendingChunks = Array.from({ length: 70 }, (_, i) => ({
    id: `chunk-${i}`,
    content: `content ${i}`,
  }))
  const executeRawCalls: CapturedCall[] = []
  const queryRawCalls: CapturedCall[] = []
  const prisma = buildPrismaStub({
    page: PAGE,
    pendingChunks,
    executeRawCalls,
    queryRawCalls,
  })

  const batchSizes: number[] = []
  const usages: unknown[] = []
  const modelClient = {
    embedMany: async (texts: string[], options: unknown) => {
      batchSizes.push(texts.length)
      usages.push(options)
      return texts.map(() => Array<number>(EMBEDDING_DIMENSIONS).fill(0.1))
    },
    embeddingModel: EMBEDDING_MODEL,
  } as unknown as ModelClient

  await executeKnowledgeEmbedJob({ modelClient, prisma }, PAYLOAD)

  assert.deepEqual(batchSizes, [64, 6])
  assert.deepEqual(
    usages.map((entry) => (entry as { usage: unknown }).usage),
    [
      {
        actorId: PAYLOAD.origin.actorId,
        actorType: PAYLOAD.origin.actorType,
        agentId: PAYLOAD.origin.agentId,
        channelId: PAGE.channelId,
        correlationId: null,
        organizationId: PAYLOAD.organizationId,
        projectId: PAGE.projectId,
        requestId: PAYLOAD.origin.requestId,
        runId: PAYLOAD.origin.runId,
        systemComponent: PAYLOAD.origin.systemComponent,
        teamId: PAYLOAD.origin.teamId,
        threadId: PAGE.threadId,
        userId: PAYLOAD.origin.userId,
      },
      {
        actorId: PAYLOAD.origin.actorId,
        actorType: PAYLOAD.origin.actorType,
        agentId: PAYLOAD.origin.agentId,
        channelId: PAGE.channelId,
        correlationId: null,
        organizationId: PAYLOAD.organizationId,
        projectId: PAGE.projectId,
        requestId: PAYLOAD.origin.requestId,
        runId: PAYLOAD.origin.runId,
        systemComponent: PAYLOAD.origin.systemComponent,
        teamId: PAYLOAD.origin.teamId,
        threadId: PAGE.threadId,
        userId: PAYLOAD.origin.userId,
      },
    ],
  )
  // copy step + 2 batch UPDATEs + stale-version delete
  assert.equal(executeRawCalls.length, 4)
  const updateCalls = executeRawCalls.filter((c) => c.sql.includes('embedding = v.embedding::vector'))
  assert.equal(updateCalls.length, 2)
  for (const call of updateCalls) {
    assert.ok(call.values.includes(EMBEDDING_MODEL))
    assert.ok(call.values.includes(EMBEDDING_DIMENSIONS))
  }
  assert.ok(executeRawCalls.at(-1)!.sql.includes('DELETE FROM knowledge_page_chunks'))
})

const UOA_IDENTITY = {
  organizationId: 'uoa-org',
  subject: 'uoa-subject',
  teamId: 'uoa-team',
  tokenVersion: 19,
}

test('executeKnowledgeEmbedJob signs with the saving session identity captured in its origin', async () => {
  const prisma = buildPrismaStub({
    page: PAGE,
    pendingChunks: [{ id: 'chunk-1', content: 'content' }],
    executeRawCalls: [],
    queryRawCalls: [],
  })
  const usages: Array<Record<string, unknown>> = []
  const modelClient = {
    embedMany: async (texts: string[], options: { usage: Record<string, unknown> }) => {
      usages.push(options.usage)
      return texts.map(() => Array<number>(EMBEDDING_DIMENSIONS).fill(0.1))
    },
    embeddingModel: EMBEDDING_MODEL,
  } as unknown as ModelClient

  await executeKnowledgeEmbedJob(
    { ledgerSigningConfigured: true, modelClient, prisma },
    { ...PAYLOAD, origin: { ...PAYLOAD.origin, uoaIdentity: UOA_IDENTITY } },
  )

  assert.equal(usages.length, 1)
  assert.deepEqual(usages[0]!['uoaIdentity'], UOA_IDENTITY)
})

test('executeKnowledgeEmbedJob skips the provider under signing when the origin has no session identity', async () => {
  const executeRawCalls: CapturedCall[] = []
  const prisma = buildPrismaStub({
    page: PAGE,
    pendingChunks: [{ id: 'chunk-1', content: 'content' }],
    executeRawCalls,
    queryRawCalls: [],
  })
  let embedManyCalls = 0
  const modelClient = {
    embedMany: async () => {
      embedManyCalls += 1
      throw new Error('Ledger requires a linked UnlikeOtherAI SSO identity for the originating user.')
    },
    embeddingModel: EMBEDDING_MODEL,
  } as unknown as ModelClient
  const originalWarn = console.warn
  console.warn = () => {}
  try {
    await assert.doesNotReject(
      executeKnowledgeEmbedJob({ ledgerSigningConfigured: true, modelClient, prisma }, PAYLOAD),
    )
  } finally {
    console.warn = originalWarn
  }

  assert.equal(embedManyCalls, 0)
  assert.equal(executeRawCalls.filter((c) => c.sql.includes('embedding = v.embedding::vector')).length, 0)
})

test('executeKnowledgeEmbedJob skips vectors with the wrong dims without throwing', async () => {
  const pendingChunks = [
    { id: 'good-chunk', content: 'ok' },
    { id: 'bad-chunk', content: 'bad' },
  ]
  const executeRawCalls: CapturedCall[] = []
  const queryRawCalls: CapturedCall[] = []
  const prisma = buildPrismaStub({
    page: PAGE,
    pendingChunks,
    executeRawCalls,
    queryRawCalls,
  })

  const modelClient = {
    embedMany: async () => [
      Array<number>(EMBEDDING_DIMENSIONS).fill(0.1),
      Array<number>(EMBEDDING_DIMENSIONS - 1).fill(0.1),
    ],
    embeddingModel: EMBEDDING_MODEL,
  } as unknown as ModelClient

  const originalConsoleError = console.error
  const errorLogs: unknown[] = []
  console.error = (...args: unknown[]) => {
    errorLogs.push(args)
  }

  try {
    await assert.doesNotReject(executeKnowledgeEmbedJob({ modelClient, prisma }, PAYLOAD))
  } finally {
    console.error = originalConsoleError
  }

  assert.equal(errorLogs.length, 1)

  const updateCall = executeRawCalls.find((c) => c.sql.includes('embedding = v.embedding::vector'))
  assert.ok(updateCall)
  assert.ok(updateCall!.values.includes('good-chunk'))
  assert.ok(!updateCall!.values.includes('bad-chunk'))
})


test('retained private knowledge version never reads chunks or deployment client properties', async () => {
  let metadata = 0
  const prisma = { $transaction: async (run: (tx: Prisma.TransactionClient) => Promise<unknown>) => run({
    $queryRaw: async (query: SqlLike) => { metadata++
      return query.sql.includes('RETURNING v.embedding_source') ? [{ source: 'omitted_private_source' }] : []
    }, $executeRaw: async () => 1,
  } as unknown as Prisma.TransactionClient),
    get knowledgePage() { throw new Error('Private page consumer reached') },
  } as unknown as PrismaClient
  const modelClient = new Proxy({}, { get() { throw new Error('Private deployment client reached') } }) as ModelClient
  await executeKnowledgeEmbedJob({ prisma, modelClient }, PAYLOAD)
  assert.equal(metadata, 2)
})

test('executeKnowledgeEmbedJob resolves owning team from the page space when page.teamId is null', async () => {
  const executeRawCalls: CapturedCall[] = []
  const prisma = buildPrismaStub({
    page: { ...PAGE, teamId: null },
    pendingChunks: [{ id: 'chunk-1', content: 'personal doc text' }],
    executeRawCalls,
    queryRawCalls: [],
    spaceTeamId: PAYLOAD.origin.teamId,
  })
  const usages: Array<Record<string, unknown>> = []
  const modelClient = {
    embedMany: async (texts: string[], options: { usage: Record<string, unknown> }) => {
      usages.push(options.usage)
      return texts.map(() => Array<number>(EMBEDDING_DIMENSIONS).fill(0.1))
    },
    embeddingModel: EMBEDDING_MODEL,
  } as unknown as ModelClient

  await executeKnowledgeEmbedJob({ modelClient, prisma }, PAYLOAD)

  assert.equal(usages.length, 1)
  assert.equal(usages[0]!['teamId'], PAYLOAD.origin.teamId)
})

test('executeKnowledgeEmbedJob rejects cross-team and unbound spaces without calling the model', async () => {
  for (const [pageTeamId, spaceTeamId] of [
    ['aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', undefined],
    [null, 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'],
    [null, null],
  ] as const) {
    let embedManyCalls = 0
    const prisma = buildPrismaStub({
      page: { ...PAGE, teamId: pageTeamId },
      pendingChunks: [{ id: 'chunk-1', content: 'content' }],
      executeRawCalls: [],
      queryRawCalls: [],
      spaceTeamId,
    })
    const modelClient = {
      embedMany: async () => {
        embedManyCalls += 1
        return []
      },
      embeddingModel: EMBEDDING_MODEL,
    } as unknown as ModelClient

    await assert.rejects(
      executeKnowledgeEmbedJob({ modelClient, prisma }, PAYLOAD),
      /Knowledge embedding origin does not match the saved page team/,
    )
    assert.equal(embedManyCalls, 0)
  }
})
