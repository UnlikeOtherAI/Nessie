import assert from 'node:assert/strict'
import test from 'node:test'
import { installFakeMemoryTransaction } from './helpers/fake-memory-transaction.js'
import { createSearchPoolStub, searchAuthority } from './helpers/search-fixture.js'

installFakeMemoryTransaction()
const { searchAndLogThoughts } = await import('../src/search.js')

test('searchAndLogThoughts skips embeddings for lexical mode', async () => {
  const authority = await searchAuthority('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb')
  let embedCalled = false
  const queries: { params: unknown[] | undefined; sql: string }[] = []

  const pool = createSearchPoolStub((sql, params) => {
    queries.push({ params, sql })

    if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') return { rows: [] }
    if (sql.includes('match_thoughts_lexical')) {
      return { rows: [{
        content: 'The deploy pipeline uses GitHub Actions.',
        created_at: '2026-04-08T20:00:00.000Z',
        id: '44444444-4444-4444-4444-444444444444',
        importance: 0.5,
        metadata: null,
        owner_type: 'service',
        similarity: 0.61,
        visibility: 'organization',
      }] }
    }
    if (sql.includes('UPDATE thoughts')) return { rowCount: 1, rows: [] }
    if (sql.includes('INSERT INTO thought_recalls')) {
      return { rowCount: 1, rows: [{
        id: '55555555-5555-5555-5555-555555555555',
        rankPosition: 1,
        retrievalMode: 'lexical',
        contentId: '44444444-4444-4444-4444-444444444444',
        thoughtId: '44444444-4444-4444-4444-444444444444',
      }] }
    }
    throw new Error(`Unexpected query: ${sql}`)
  })

  const results = await authority.run(() => searchAndLogThoughts(
    {
      mode: 'lexical',
      organizationId: '33333333-3333-3333-3333-333333333333',
      teamId: '33333333-3333-4333-8333-333333333335',
      outputAudienceId: '77777777-7777-7777-7777-777777777777',
      outputAudienceType: 'user',
      query: 'deploy pipeline actions',
      threshold: 0.55,
      userId: 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
    },
    {
      modelClient: { embed: async () => { embedCalled = true; return [0.25, 0.5, 0.75] } },
      pool,
    },
  ))

  assert.equal(embedCalled, false)
  assert.equal(results[0]?.retrievalMode, 'lexical')
  assert.ok(queries.some((query) => query.sql.includes('match_thoughts_lexical') && query.params?.[5] === 0.55))
})

test('searchAndLogThoughts reuses a supplied query embedding', async () => {
  const authority = await searchAuthority('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb')
  let embedCalled = false
  const pool = createSearchPoolStub((sql, params) => {
    if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') return { rows: [] }
    if (sql.includes('match_thoughts_hybrid')) {
      assert.equal(params?.[0], '[0.25,0.5,0.75]')
      return { rows: [] }
    }
    throw new Error(`Unexpected query: ${sql}`)
  })

  const results = await authority.run(() => searchAndLogThoughts(
    {
      mode: 'hybrid',
      organizationId: '33333333-3333-3333-3333-333333333333',
      teamId: '33333333-3333-4333-8333-333333333335',
      outputAudienceId: '77777777-7777-7777-7777-777777777777',
      outputAudienceType: 'user',
      query: 'shared global search query',
      queryEmbedding: [0.25, 0.5, 0.75],
      userId: 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
    },
    {
      modelClient: { embed: async () => { embedCalled = true; return [1] } },
      pool,
    },
  ))

  assert.equal(embedCalled, false)
  assert.deepEqual(results, [])
})

test('searchAndLogThoughts keeps hybrid lexical search when inference is unavailable', async () => {
  const authority = await searchAuthority('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb')
  let embedCalled = false
  const pool = createSearchPoolStub((sql, params) => {
    if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') return { rows: [] }
    if (sql.includes('match_thoughts_hybrid')) {
      assert.equal(params?.[0], null)
      return { rows: [] }
    }
    throw new Error(`Unexpected query: ${sql}`)
  })

  const results = await authority.run(() => searchAndLogThoughts(
    {
      mode: 'hybrid',
      organizationId: '33333333-3333-3333-3333-333333333333',
      teamId: '33333333-3333-4333-8333-333333333335',
      outputAudienceId: '77777777-7777-7777-7777-777777777777',
      outputAudienceType: 'user',
      query: 'lexical fallback',
      queryEmbedding: null,
      userId: 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
    },
    {
      modelClient: { embed: async () => { embedCalled = true; return [1] } },
      pool,
    },
  ))

  assert.equal(embedCalled, false)
  assert.deepEqual(results, [])
})
