import assert from 'node:assert/strict'
import test from 'node:test'
import type { Pool } from 'pg'
import { searchAndLogThoughts, searchAndLogThoughtsInScopes } from '../src/search.js'

type QueryResult = {
  rowCount?: number | null
  rows: Record<string, unknown>[]
}

const createPoolStub = (
  handler: (sql: string, params: unknown[] | undefined) => QueryResult | Promise<QueryResult>,
): Pool => {
  const client = {
    query: async (sql: string, params?: unknown[]) => handler(sql, params),
    release: () => undefined,
  }

  return {
    connect: async () => client,
  } as unknown as Pool
}

test('searchAndLogThoughts logs hybrid recalls and attaches recall ids', async () => {
  const queries: { params: unknown[] | undefined; sql: string }[] = []
  let embeddedText: string | null = null

  const pool = createPoolStub((sql, params) => {
    queries.push({ params, sql })

    if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') {
      return { rows: [] }
    }

    if (sql.includes('match_thoughts_hybrid')) {
      return {
        rows: [
          {
            content: 'Phone verification is required for KYC compliance.',
            created_at: '2026-04-08T20:00:00.000Z',
            id: '11111111-1111-1111-1111-111111111111',
            importance: 0.9,
            metadata: null,
            owner_type: 'user',
            similarity: 0.82,
            visibility: 'organization',
          },
        ],
      }
    }

    if (sql.includes('UPDATE thoughts')) {
      return { rowCount: 1, rows: [] }
    }

    if (sql.includes('INSERT INTO thought_recalls')) {
      return {
        rowCount: 1,
        rows: [
          {
            id: '22222222-2222-2222-2222-222222222222',
            rankPosition: 1,
            retrievalMode: 'hybrid',
            contentId: '11111111-1111-1111-1111-111111111111',
            thoughtId: '11111111-1111-1111-1111-111111111111',
          },
        ],
      }
    }

    throw new Error(`Unexpected query: ${sql}`)
  })

  const results = await searchAndLogThoughts(
    {
      organizationId: '33333333-3333-3333-3333-333333333333',
      outputAudienceId: '66666666-6666-6666-6666-666666666666',
      outputAudienceType: 'channel',
      query: 'Why do we require phone verification?',
      teamId: '99999999-9999-9999-9999-999999999999',
      userId: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
    },
    {
      modelClient: {
        embed: async (text) => {
          embeddedText = text
          return [0.25, 0.5, 0.75]
        },
      },
      pool,
    },
  )

  assert.equal(embeddedText, 'Why do we require phone verification?')
  assert.equal(results.length, 1)
  assert.equal(results[0]?.recallId, '22222222-2222-2222-2222-222222222222')
  // The selected team is a parameter of the ranking query itself, not a filter after it.
  assert.ok(
    queries.some(
      (query) =>
        query.sql.includes('match_thoughts_hybrid')
        && query.sql.includes('$9::uuid')
        && query.params?.[4] === 'channel'
        && query.params?.[5] === '66666666-6666-6666-6666-666666666666'
        && query.params?.[8] === '99999999-9999-9999-9999-999999999999',
    ),
  )
  assert.ok(
    queries.some(
      (query) =>
        query.sql.includes('INSERT INTO thought_recalls')
        && Array.isArray(query.params?.[1])
        && (query.params?.[1] as string[])[0] === 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
        && Array.isArray(query.params?.[4])
        && (query.params?.[4] as string[])[0] === 'channel'
        && Array.isArray(query.params?.[10])
        && (query.params?.[10] as string[])[0] === 'hybrid',
    ),
  )
})

test('searchAndLogThoughtsInScopes queries the multi-scope function and logs scope-less recalls', async () => {
  const queries: { params: unknown[] | undefined; sql: string }[] = []
  let embeddingUsage: unknown = null

  const pool = createPoolStub((sql, params) => {
    queries.push({ params, sql })

    if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') {
      return { rows: [] }
    }

    if (sql.includes('match_thoughts_in_scopes')) {
      return {
        rows: [
          {
            content: 'The team agreed to ship the beta on Friday.',
            created_at: '2026-04-08T20:00:00.000Z',
            id: '11111111-1111-1111-1111-111111111111',
            importance: 0.7,
            metadata: null,
            owner_type: 'agent',
            similarity: 0.71,
            visibility: 'channel',
          },
        ],
      }
    }

    if (sql.includes('UPDATE thoughts')) {
      return { rowCount: 1, rows: [] }
    }

    if (sql.includes('INSERT INTO thought_recalls')) {
      return {
        rowCount: 1,
        rows: [
          {
            id: '22222222-2222-2222-2222-222222222222',
            rankPosition: 1,
            retrievalMode: 'hybrid',
            contentId: '11111111-1111-1111-1111-111111111111',
            thoughtId: '11111111-1111-1111-1111-111111111111',
          },
        ],
      }
    }

    throw new Error(`Unexpected query: ${sql}`)
  })

  const results = await searchAndLogThoughtsInScopes(
    {
      audienceIds: ['66666666-6666-6666-6666-666666666666', '88888888-8888-8888-8888-888888888888'],
      audienceTypes: ['channel', 'team'],
      channelId: '66666666-6666-6666-6666-666666666666',
      projectId: '33333333-3333-4333-8333-333333333334',
      teamId: '33333333-3333-4333-8333-333333333335',
      threadId: '33333333-3333-4333-8333-333333333336',
      taskId: '33333333-3333-4333-8333-333333333337',
      runId: '33333333-3333-4333-8333-333333333338',
      agentId: '99999999-9999-9999-9999-999999999999',
      agentKind: 'personal_assistant',
      actorId: '99999999-9999-9999-9999-999999999999',
      actorType: 'agent',
      requestId: 'request-1',
      correlationId: 'correlation-1',
      organizationId: '33333333-3333-3333-3333-333333333333',
      query: 'When does the beta ship?',
      runningAgentId: '99999999-9999-9999-9999-999999999999',
      selectedTeamId: '33333333-3333-4333-8333-333333333335',
      userId: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
    },
    {
      modelClient: {
        embed: async (_text, options) => {
          embeddingUsage = options?.usage
          return [0.25, 0.5, 0.75]
        },
      },
      pool,
    },
  )

  assert.equal(results.length, 1)
  assert.equal(results[0]?.recallId, '22222222-2222-2222-2222-222222222222')
  assert.deepEqual(embeddingUsage, {
    organizationId: '33333333-3333-3333-3333-333333333333',
    userId: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
    projectId: '33333333-3333-4333-8333-333333333334',
    teamId: '33333333-3333-4333-8333-333333333335',
    channelId: '66666666-6666-6666-6666-666666666666',
    sessionId: null,
    threadId: '33333333-3333-4333-8333-333333333336',
    taskId: '33333333-3333-4333-8333-333333333337',
    runId: '33333333-3333-4333-8333-333333333338',
    agentId: '99999999-9999-9999-9999-999999999999',
    agentKind: 'personal_assistant',
    actorId: '99999999-9999-9999-9999-999999999999',
    actorType: 'agent',
    requestId: 'request-1',
    correlationId: 'correlation-1',
  })

  // The multi-scope function receives the zipped audience arrays + running agent.
  assert.ok(
    queries.some(
      (query) =>
        query.sql.includes('match_thoughts_in_scopes')
        && Array.isArray(query.params?.[3])
        && (query.params?.[3] as string[])[0] === 'channel'
        && Array.isArray(query.params?.[4])
        && (query.params?.[4] as string[])[1] === '88888888-8888-8888-8888-888888888888'
        && query.params?.[5] === 'channel'
        && query.params?.[6] === '66666666-6666-6666-6666-666666666666'
        && query.params?.[7] === '99999999-9999-9999-9999-999999999999'
        && query.params?.[10] === '33333333-3333-4333-8333-333333333335',
    ),
  )

  // Recalls are logged with a null output audience (multi-scope, not one scope).
  assert.ok(
    queries.some(
      (query) =>
        query.sql.includes('INSERT INTO thought_recalls')
        && Array.isArray(query.params?.[4])
        && (query.params?.[4] as Array<string | null>)[0] === null,
    ),
  )
})

// A caller that searches deeper than it keeps (a project-write recall) must not
// refresh the thoughts it threw away: access feeds every later ranking.
test('searchAndLogThoughtsInScopes marks accessed and logs only what retain keeps', async () => {
  const KEPT = '11111111-1111-1111-1111-111111111112'
  const DROPPED = '11111111-1111-1111-1111-111111111111'
  const queries: { params: unknown[] | undefined; sql: string }[] = []
  const row = (id: string, similarity: number) => ({
    content: `Thought ${id}`,
    created_at: '2026-04-08T20:00:00.000Z',
    id,
    importance: 0.7,
    metadata: null,
    owner_type: 'agent',
    similarity,
    visibility: 'organization',
  })

  const pool = createPoolStub((sql, params) => {
    queries.push({ params, sql })
    if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') return { rows: [] }
    if (sql.includes('match_thoughts_in_scopes')) return { rows: [row(DROPPED, 0.9), row(KEPT, 0.8)] }
    if (sql.includes('UPDATE thoughts')) return { rowCount: 1, rows: [] }
    if (sql.includes('INSERT INTO thought_recalls')) {
      return {
        rowCount: 1,
        rows: [{
          contentId: KEPT,
          id: '22222222-2222-2222-2222-222222222222',
          rankPosition: 2,
          retrievalMode: 'hybrid',
          thoughtId: KEPT,
        }],
      }
    }
    throw new Error(`Unexpected query: ${sql}`)
  })

  let offered: string[] = []
  const results = await searchAndLogThoughtsInScopes(
    {
      audienceIds: ['33333333-3333-3333-3333-333333333333'],
      audienceTypes: ['organization'],
      channelId: '66666666-6666-6666-6666-666666666666',
      organizationId: '33333333-3333-3333-3333-333333333333',
      query: 'webhook',
      runningAgentId: '99999999-9999-9999-9999-999999999999',
      selectedTeamId: '33333333-3333-4333-8333-333333333335',
      userId: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
    },
    { modelClient: { embed: async () => [0.1] }, pool },
    async (ranked) => {
      offered = ranked.map(({ id }) => id)
      return ranked.filter(({ id }) => id === KEPT)
    },
  )

  assert.deepEqual(offered, [DROPPED, KEPT], 'retain sees the whole ranking')
  assert.deepEqual(results.map(({ id, rankPosition, recallId }) => ({ id, rankPosition, recallId })), [
    { id: KEPT, rankPosition: 2, recallId: '22222222-2222-2222-2222-222222222222' },
  ])
  const bumped = queries.filter((query) => query.sql.includes('UPDATE thoughts'))
  assert.deepEqual(bumped.map((query) => query.params?.[0]), [[KEPT]])
  const logged = queries.filter((query) => query.sql.includes('INSERT INTO thought_recalls'))
  assert.deepEqual(logged.map((query) => query.params?.[0]), [[KEPT]])
})

test('searchAndLogThoughtsInScopes returns nothing when no scopes are accessible', async () => {
  const pool = createPoolStub((sql) => {
    if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') {
      return { rows: [] }
    }
    throw new Error(`Unexpected query: ${sql}`)
  })

  const results = await searchAndLogThoughtsInScopes(
    {
      audienceIds: [],
      audienceTypes: [],
      channelId: '66666666-6666-6666-6666-666666666666',
      organizationId: '33333333-3333-3333-3333-333333333333',
      query: 'anything',
      runningAgentId: '99999999-9999-9999-9999-999999999999',
      selectedTeamId: '33333333-3333-4333-8333-333333333335',
      userId: null,
    },
    { modelClient: { embed: async () => [0.1] }, pool },
  )

  assert.equal(results.length, 0)
})

test('searchAndLogThoughts skips embeddings for lexical mode', async () => {
  let embedCalled = false
  const queries: { params: unknown[] | undefined; sql: string }[] = []

  const pool = createPoolStub((sql, params) => {
    queries.push({ params, sql })

    if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') {
      return { rows: [] }
    }

    if (sql.includes('match_thoughts_lexical')) {
      return {
        rows: [
          {
            content: 'The deploy pipeline uses GitHub Actions.',
            created_at: '2026-04-08T20:00:00.000Z',
            id: '44444444-4444-4444-4444-444444444444',
            importance: 0.5,
            metadata: null,
            owner_type: 'service',
            similarity: 0.61,
            visibility: 'organization',
          },
        ],
      }
    }

    if (sql.includes('UPDATE thoughts')) {
      return { rowCount: 1, rows: [] }
    }

    if (sql.includes('INSERT INTO thought_recalls')) {
      return {
        rowCount: 1,
        rows: [
          {
            id: '55555555-5555-5555-5555-555555555555',
            rankPosition: 1,
            retrievalMode: 'lexical',
            contentId: '44444444-4444-4444-4444-444444444444',
            thoughtId: '44444444-4444-4444-4444-444444444444',
          },
        ],
      }
    }

    throw new Error(`Unexpected query: ${sql}`)
  })

  const results = await searchAndLogThoughts(
    {
      mode: 'lexical',
      organizationId: '33333333-3333-3333-3333-333333333333',
      outputAudienceId: '77777777-7777-7777-7777-777777777777',
      outputAudienceType: 'user',
      query: 'deploy pipeline actions',
      threshold: 0.55,
      teamId: '99999999-9999-9999-9999-999999999999',
      userId: 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
    },
    {
      modelClient: {
        embed: async () => {
          embedCalled = true
          return [0.25, 0.5, 0.75]
        },
      },
      pool,
    },
  )

  assert.equal(embedCalled, false)
  assert.equal(results[0]?.retrievalMode, 'lexical')
  assert.ok(
    queries.some(
      (query) =>
        query.sql.includes('match_thoughts_lexical')
        && query.params?.[5] === 0.55,
    ),
  )
})

test('searchAndLogThoughts reuses a supplied query embedding', async () => {
  let embedCalled = false
  const pool = createPoolStub((sql, params) => {
    if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') return { rows: [] }
    if (sql.includes('match_thoughts_hybrid')) {
      assert.equal(params?.[0], '[0.25,0.5,0.75]')
      return { rows: [] }
    }
    throw new Error(`Unexpected query: ${sql}`)
  })

  const results = await searchAndLogThoughts(
    {
      mode: 'hybrid',
      organizationId: '33333333-3333-3333-3333-333333333333',
      outputAudienceId: '77777777-7777-7777-7777-777777777777',
      outputAudienceType: 'user',
      query: 'shared global search query',
      queryEmbedding: [0.25, 0.5, 0.75],
      teamId: '99999999-9999-9999-9999-999999999999',
      userId: 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
    },
    {
      modelClient: {
        embed: async () => {
          embedCalled = true
          return [1]
        },
      },
      pool,
    },
  )

  assert.equal(embedCalled, false)
  assert.deepEqual(results, [])
})

// docs/plans/2026-12-09-nessie-ontology/step2-search-sweep.md §5: a slow
// embedding must never hold a pooled connection or an open transaction.
const recordingPool = (events: string[]): Pool => ({
  connect: async () => {
    events.push('connect')
    return {
      query: async (sql: string) => {
        if (sql === 'BEGIN') events.push('BEGIN')
        return { rowCount: 0, rows: [] }
      },
      release: () => undefined,
    }
  },
}) as unknown as Pool

test('both recall searches ask the model for the vector before taking a connection', async () => {
  for (const kind of ['person', 'run'] as const) {
    const events: string[] = []
    const modelClient = {
      embed: async () => {
        events.push('embed')
        return [0.25, 0.5, 0.75]
      },
    }
    if (kind === 'person') {
      await searchAndLogThoughts({
        mode: 'hybrid', organizationId: '33333333-3333-3333-3333-333333333333',
        outputAudienceId: '77777777-7777-7777-7777-777777777777', outputAudienceType: 'user',
        query: 'embed first', teamId: '99999999-9999-9999-9999-999999999999',
        userId: 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
      }, { modelClient, pool: recordingPool(events) })
    } else {
      await searchAndLogThoughtsInScopes({
        audienceIds: ['66666666-6666-6666-6666-666666666666'], audienceTypes: ['channel'],
        channelId: '66666666-6666-6666-6666-666666666666', organizationId: '33333333-3333-3333-3333-333333333333',
        query: 'embed first', runningAgentId: '99999999-9999-9999-9999-999999999999', userId: null,
      }, { modelClient, pool: recordingPool(events) })
    }
    assert.deepEqual(events.slice(0, 3), ['embed', 'connect', 'BEGIN'], kind)
  }
})

test('searchAndLogThoughts keeps hybrid lexical search when inference is unavailable', async () => {
  let embedCalled = false
  const pool = createPoolStub((sql, params) => {
    if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') return { rows: [] }
    if (sql.includes('match_thoughts_hybrid')) {
      assert.equal(params?.[0], null)
      return { rows: [] }
    }
    throw new Error(`Unexpected query: ${sql}`)
  })

  const results = await searchAndLogThoughts(
    {
      mode: 'hybrid',
      organizationId: '33333333-3333-3333-3333-333333333333',
      outputAudienceId: '77777777-7777-7777-7777-777777777777',
      outputAudienceType: 'user',
      query: 'lexical fallback',
      queryEmbedding: null,
      teamId: '99999999-9999-9999-9999-999999999999',
      userId: 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
    },
    {
      modelClient: {
        embed: async () => {
          embedCalled = true
          return [1]
        },
      },
      pool,
    },
  )

  assert.equal(embedCalled, false)
  assert.deepEqual(results, [])
})
