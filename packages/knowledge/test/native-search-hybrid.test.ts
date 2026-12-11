import assert from 'node:assert/strict'
import test from 'node:test'

import type { PrismaClient } from '@prisma/client'
import type { FusedRetrievalResult } from '@nessie/retrieval'
import { EMBEDDING_DIMENSIONS } from '@nessie/schemas'
import {
  groupFusedChunksByPage,
  searchNativePagesHybrid,
  snippetAroundMatch,
  truncateSnippet,
} from '../src/native-search-hybrid.js'
import type { SpaceViewer, SpaceViewerAgentScopes } from '../src/access.js'

const organizationId = '00000000-0000-4000-8000-000000000001'
const fullWidthVector = Array.from({ length: EMBEDDING_DIMENSIONS }, (_, index) => (index === 0 ? 1 : 0))
const pageA = '00000000-0000-4000-8000-000000000010'
const pageB = '00000000-0000-4000-8000-000000000011'
const now = new Date('2026-05-31T10:00:00.000Z')

type FakeChunkCandidate = {
  id: string
  createdAt: Date
  pageId: string
  versionId: string
  content: string
  startOffset: number
  endOffset: number
}

const fusedResult = (
  id: string,
  pageId: string,
  content: string,
  similarity: number,
): FusedRetrievalResult<FakeChunkCandidate> => ({
  candidate: { id, createdAt: now, pageId, versionId: `${pageId}-version`, content, startOffset: 0, endOffset: content.length },
  lexicalRank: 1,
  outcomeScore: 0,
  recencyScore: 1,
  rrfScore: similarity,
  semanticRank: null,
  similarity,
})

test('groupFusedChunksByPage keeps at most 3 passages per page, best-scoring first', () => {
  const fused = [
    fusedResult('c1', pageA, 'first chunk', 0.9),
    fusedResult('c2', pageA, 'second chunk', 0.8),
    fusedResult('c3', pageA, 'third chunk', 0.7),
    fusedResult('c4', pageA, 'fourth chunk (dropped)', 0.6),
    fusedResult('c5', pageB, 'other page chunk', 0.5),
  ]

  const grouped = groupFusedChunksByPage(fused, 10)

  assert.deepEqual(grouped.map((g) => g.pageId), [pageA, pageB])
  assert.equal(grouped[0]?.passages.length, 3)
  assert.equal(grouped[0]?.score, 0.9)
  assert.deepEqual(
    grouped[0]?.passages.map((p) => p.content),
    ['first chunk', 'second chunk', 'third chunk'],
  )
  assert.equal(grouped[1]?.score, 0.5)
})

test('groupFusedChunksByPage orders pages by first (best) appearance and respects the limit', () => {
  const fused = [
    fusedResult('c1', pageB, 'best of B', 0.95),
    fusedResult('c2', pageA, 'best of A', 0.4),
  ]

  const grouped = groupFusedChunksByPage(fused, 1)

  assert.deepEqual(grouped.map((g) => g.pageId), [pageB])
})

test('truncateSnippet leaves short content untouched', () => {
  assert.equal(truncateSnippet('short content'), 'short content')
})

test('truncateSnippet truncates on a word boundary and appends an ellipsis', () => {
  const content = 'a'.repeat(50) + ' ' + 'b'.repeat(50)
  const snippet = truncateSnippet(content, 60)

  assert.equal(snippet, `${'a'.repeat(50)}…`)
  assert.ok(snippet.length <= 60 + 1)
})

test('snippetAroundMatch windows the snippet around a late match', () => {
  const content = 'filler words here '.repeat(30) + 'terraform drift remediation closes the loop'
  const snippet = snippetAroundMatch(content, 'terraform drift', 120)

  assert.ok(snippet.includes('terraform'), snippet)
  assert.ok(snippet.startsWith('…'))
  assert.ok(snippet.length <= 121)
})

test('snippetAroundMatch falls back to head truncation without a literal match', () => {
  const content = 'x'.repeat(40) + ' ' + 'y'.repeat(200)
  const snippet = snippetAroundMatch(content, 'unrelated semantic query', 60)

  assert.equal(snippet, truncateSnippet(content, 60))
})

test('snippetAroundMatch keeps early matches on the head-truncation path', () => {
  const content = 'terraform appears immediately ' + 'z'.repeat(400)
  const snippet = snippetAroundMatch(content, 'terraform', 80)

  assert.ok(snippet.includes('terraform'))
  assert.ok(!snippet.startsWith('…'))
})

test('snippetAroundMatch windows on a word in any script, not only ASCII', () => {
  // An ASCII-only split reads no word at all in this query and shows the head.
  const content = `${'Вступительные заметки к проекту. '.repeat(12)}Округление счетов меняется с января.`
  const snippet = snippetAroundMatch(content, 'округление счетов', 80)

  assert.ok(snippet.startsWith('…'), snippet)
  assert.ok(snippet.includes('Округление'), snippet)
})

test('searchNativePagesHybrid issues only the lexical query when queryEmbedding is null', async () => {
  const queries: string[] = []
  const prisma = {
    $queryRaw: async (query: { sql: string }) => {
      queries.push(query.sql)
      return []
    },
    knowledgePage: { findMany: async () => [] },
  } as unknown as PrismaClient

  const result = await searchNativePagesHybrid(prisma, {
    organizationId,
    query: 'runbook',
    queryEmbedding: null,
  })

  assert.equal(queries.length, 1)
  assert.match(queries[0] ?? '', /to_tsquery\('english'/)
  assert.deepEqual(result, { data: [], meta: { cursor: null, hasMore: false } })
})

test('searchNativePagesHybrid issues both channels when the query has embedding model identity', async () => {
  const queries: string[] = []
  const prisma = {
    $queryRaw: async (query: { sql: string }) => {
      queries.push(query.sql)
      return []
    },
    knowledgePage: { findMany: async () => [] },
  } as unknown as PrismaClient

  await searchNativePagesHybrid(prisma, {
    organizationId,
    query: 'runbook',
    queryEmbedding: fullWidthVector,
    embeddingModel: 'test-embedding-v1',
  })

  assert.equal(queries.length, 2)
  assert.match(queries[0] ?? '', /to_tsquery\('english'/)
  assert.match(queries[1] ?? '', /embedding <=>/)
  assert.match(queries[1] ?? '', /WITH admitted AS MATERIALIZED/)
  assert.match(queries[1] ?? '', /FROM admitted[\s\S]*ORDER BY distance ASC, id ASC\s+LIMIT/)
  assert.match(queries[1] ?? '', /c\.embedding_model =/)
})

test('searchNativePagesHybrid keeps only lexical retrieval when a vector has no model identity', async () => {
  const queries: string[] = []
  const prisma = {
    $queryRaw: async (query: { sql: string }) => {
      queries.push(query.sql)
      return []
    },
    knowledgePage: { findMany: async () => [] },
  } as unknown as PrismaClient

  await searchNativePagesHybrid(prisma, {
    organizationId,
    query: 'runbook',
    queryEmbedding: fullWidthVector,
  })

  assert.equal(queries.length, 1)
  assert.match(queries[0] ?? '', /to_tsquery\('english'/)
})

test('searchNativePagesHybrid filters chunks to a ticket when taskId is supplied', async () => {
  const queries: string[] = []
  const prisma = {
    $queryRaw: async (query: { sql: string }) => {
      queries.push(query.sql)
      return []
    },
    knowledgePage: { findMany: async () => [] },
  } as unknown as PrismaClient

  await searchNativePagesHybrid(prisma, {
    organizationId,
    query: 'runbook',
    queryEmbedding: null,
    taskId: '00000000-0000-4000-8000-000000000099',
  })

  assert.match(queries[0] ?? '', /AND c\.task_id = /)
})

test('searchNativePagesHybrid omits the taskId filter when not supplied', async () => {
  const queries: string[] = []
  const prisma = {
    $queryRaw: async (query: { sql: string }) => {
      queries.push(query.sql)
      return []
    },
    knowledgePage: { findMany: async () => [] },
  } as unknown as PrismaClient

  await searchNativePagesHybrid(prisma, {
    organizationId,
    query: 'runbook',
    queryEmbedding: null,
  })

  assert.doesNotMatch(queries[0] ?? '', /c\.task_id/)
})

const agentScopes = (overrides: Partial<SpaceViewerAgentScopes> = {}): SpaceViewerAgentScopes => ({
  id: '00000000-0000-4000-8000-000000000020',
  parentAgentId: null,
  orgBound: true,
  channelIds: new Set(),
  teamIds: new Set(),
  projectIds: new Set(),
  memberSpaceIds: new Set(),
  ...overrides,
})

test('searchNativePagesHybrid excludes restricted/other-agent-private chunks for an agent viewer', async () => {
  const queries: string[] = []
  const prisma = {
    $queryRaw: async (query: { sql: string }) => {
      queries.push(query.sql)
      return []
    },
    knowledgePage: { findMany: async () => [] },
  } as unknown as PrismaClient
  const agentViewer: SpaceViewer = {
    bypass: false,
    userId: null,
    projectIds: new Set(),
    visibleAgentIds: new Set(),
    agent: agentScopes(),
  }

  await searchNativePagesHybrid(prisma, {
    organizationId,
    query: 'runbook',
    queryEmbedding: null,
    viewer: agentViewer,
  })

  assert.match(queries[0] ?? '', /c\.sensitivity_tier <> 'restricted'::"SensitivityTier"/)
  assert.match(queries[0] ?? '', /c\.private_to_agent_id IS NULL OR c\.private_to_agent_id = \?::uuid/)
})

test('searchNativePagesHybrid excludes agent-private chunks entirely for a user viewer', async () => {
  const queries: string[] = []
  const prisma = {
    $queryRaw: async (query: { sql: string }) => {
      queries.push(query.sql)
      return []
    },
    knowledgePage: { findMany: async () => [] },
  } as unknown as PrismaClient
  const userViewer: SpaceViewer = {
    bypass: false,
    userId: 'user-1',
    projectIds: new Set(),
    visibleAgentIds: new Set(),
  }

  await searchNativePagesHybrid(prisma, {
    organizationId,
    query: 'runbook',
    queryEmbedding: null,
    viewer: userViewer,
  })

  assert.match(queries[0] ?? '', /AND c\.private_to_agent_id IS NULL/)
  assert.doesNotMatch(queries[0] ?? '', /sensitivity_tier <> 'restricted'/)
})

test('searchNativePagesHybrid adds no chunk-privacy predicate for a bypass viewer', async () => {
  const queries: string[] = []
  const prisma = {
    $queryRaw: async (query: { sql: string }) => {
      queries.push(query.sql)
      return []
    },
    knowledgePage: { findMany: async () => [] },
  } as unknown as PrismaClient

  await searchNativePagesHybrid(prisma, {
    organizationId,
    query: 'runbook',
    queryEmbedding: null,
    viewer: {
      bypass: true,
      userId: null,
      projectIds: new Set(),
      visibleAgentIds: new Set(),
    },
  })

  assert.doesNotMatch(queries[0] ?? '', /private_to_agent_id/)
  assert.doesNotMatch(queries[0] ?? '', /sensitivity_tier <> 'restricted'/)
})

test('searchNativePagesHybrid short-circuits on blank query without hitting the database', async () => {
  const queries: string[] = []
  const prisma = {
    $queryRaw: async (query: { sql: string }) => {
      queries.push(query.sql)
      return []
    },
  } as unknown as PrismaClient

  const result = await searchNativePagesHybrid(prisma, {
    organizationId,
    query: '   ',
    queryEmbedding: null,
  })

  assert.equal(queries.length, 0)
  assert.deepEqual(result, { data: [], meta: { cursor: null, hasMore: false } })
})


test('hybrid passages from different immutable versions of one page never form one hit', () => {
  const a = fusedResult('old-chunk', pageA, 'private old publication', 0.9)
  const b = fusedResult('new-chunk', pageA, 'current published decision', 0.8)
  b.candidate.versionId = 'new-version'
  const grouped = groupFusedChunksByPage([a, b], 10)
  assert.equal(grouped.length, 2)
  assert.deepEqual(grouped.map(row => row.passages.map(passage => passage.content)),
    [['private old publication'], ['current published decision']])
  assert.notEqual(grouped[0]?.versionId, grouped[1]?.versionId)
})

// docs/plans/2026-12-09-nessie-ontology/step2-search-sweep.md §5: the card
// read says whether every version is readable, so a hit hydrates only its
// latest and published versions, never its whole history.
test('searchNativePagesHybrid hydrates only the latest and published versions of its hits', async () => {
  const includes: unknown[] = []
  const prisma = {
    $queryRaw: async (query: { sql: string }) => query.sql.includes('"visibleVersionId"')
      ? [{ id: pageA, fullAccess: true, visibleVersionId: `${pageA}-version`, spaceName: 'Docs', restricted: false }]
      : [{ id: 'chunk-1', pageId: pageA, versionId: `${pageA}-version`, content: 'runbook', startOffset: 0,
        endOffset: 7, updatedAt: now }],
    knowledgePage: {
      findMany: async (args: { include: unknown }) => {
        includes.push(args.include)
        return []
      },
    },
  } as unknown as PrismaClient
  await searchNativePagesHybrid(prisma, { organizationId, query: 'runbook', queryEmbedding: null })
  assert.equal(includes.length, 1)
  assert.equal((includes[0] as { versions: { take?: number } }).versions.take, 1)
})
