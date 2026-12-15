import assert from 'node:assert/strict'
import test from 'node:test'
import type { Pool } from 'pg'
import { createMemorySearchGenerator } from '../src/search-generator.js'

const viewer = {
  organizationId: '33333333-3333-3333-3333-333333333333',
  teamId: '99999999-9999-9999-9999-999999999999',
  userId: 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
}
const row = {
  id: '11111111-1111-1111-1111-111111111111',
  content: 'The beta ships on Friday.',
  created_at: new Date('2026-11-01T00:00:00.000Z'),
  similarity: 0.8,
}

const recordingPool = (queries: { sql: string; params: unknown[] }[]) => ({
  query: async (sql: string, params: unknown[] = []) => {
    queries.push({ sql, params })
    return { rows: sql.includes('match_thoughts_') ? [row] : [], rowCount: 0 }
  },
}) as unknown as Pool

const request = (mode: 'lexical' | 'hybrid', embedding: number[] | null) => ({
  viewer,
  query: { text: 'beta ships', lexical: 'beta:* & ships:*', mode, embedding, embeddingModel: 'm', exactIds: [] },
  take: 9,
  signal: new AbortController().signal,
})

// docs/plans/2026-12-09-nessie-ontology/step2-search-sweep.md, "Memory (T3)"; evals D9.
test('the memory generator asks the Thoughts ranking with the selected team inside it, and writes nothing', async () => {
  const queries: { sql: string; params: unknown[] }[] = []
  const generator = createMemorySearchGenerator(recordingPool(queries),
    { outputAudienceType: 'user', outputAudienceId: viewer.userId })
  const outcome = await generator.search(request('hybrid', [0.25, 0.5, 0.75]))

  assert.equal(queries.length, 1)
  assert.match(queries[0]!.sql, /match_thoughts_hybrid\(.*\$9::uuid\)/su)
  assert.deepEqual(queries[0]!.params.slice(1), ['beta ships', viewer.organizationId, viewer.userId, 'user',
    viewer.userId, 0.3, 9, viewer.teamId])
  // A read: no access update and no recall row, whatever it returns.
  assert.ok(queries.every((query) => !/UPDATE|INSERT/iu.test(query.sql)))
  assert.deepEqual(outcome, { state: 'searched', hits: [{
    card: { ref: { kind: 'memory', id: row.id }, title: row.content, context: null, state: null,
      updatedAt: '2026-11-01T00:00:00.000Z', destination: null, visual: null },
    passage: null, exact: false, basis: { thoughtId: row.id },
  }] })
})

test('the memory generator keeps the lexical lane lexical and ignores exact ids', async () => {
  const queries: { sql: string; params: unknown[] }[] = []
  const generator = createMemorySearchGenerator(recordingPool(queries),
    { outputAudienceType: 'channel', outputAudienceId: '66666666-6666-6666-6666-666666666666' })
  await generator.search({ ...request('lexical', null),
    query: { ...request('lexical', null).query, exactIds: [row.id] } })

  assert.equal(queries.length, 1)
  assert.match(queries[0]!.sql, /match_thoughts_lexical\(.*\$8::uuid\)/su)
  assert.equal(queries[0]!.params.at(-1), viewer.teamId)
  assert.equal(queries[0]!.params[3], 'channel')
})
