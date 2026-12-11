import assert from 'node:assert/strict'
import test from 'node:test'

import { thoughtFloorFor } from '../src/run/execute/memory-budget.js'
import { buildCorpus } from '../test-harness/recall-benchmark/corpus.js'
import { packRuns } from '../test-harness/recall-benchmark/pack.js'
import type { EngineRun } from '../test-harness/recall-benchmark/types.js'

test('the model-floor comparison uses ranked cosine and keeps unknown scores and learned entries', () => {
  const bank = buildCorpus(0)
  const query = bank.queries[0]!
  const corpus = { ...bank, queries: [query] }
  const ranked = bank.core.slice(0, 4).map(memory => memory.id)
  const result = { queryId: query.id, ranked: ranked.slice(0, 3), cosine: [0.59, 0.6, null],
    nearest: [], elapsedMs: 1 }
  const thoughts: EngineRun = { engine: 'thoughts', store: 'raw', size: bank.core.length,
    embeddingProfile: 'asymmetric', results: [result] }
  const learned: EngineRun = { ...thoughts, engine: 'remember',
    results: [{ ...result, ranked: [ranked[3]!], cosine: [0.1] }] }
  const baseline = packRuns(corpus, thoughts, learned)
  const filtered = packRuns(corpus, thoughts, learned, { thoughtFloor: thoughtFloorFor('jina-embeddings-v3') })
  assert.deepEqual(new Set(baseline.at(-1)!.kept), new Set(ranked))
  assert.deepEqual(new Set(filtered.at(-1)!.kept), new Set(ranked.slice(1)))
  assert.deepEqual(packRuns(corpus, thoughts, learned, { thoughtFloor: thoughtFloorFor('unregistered') }), baseline)
})

test('a learned result and its standing fact occupy one place in the prompt', () => {
  const bank = buildCorpus(0)
  const fact = bank.core.find(memory => memory.standing)!
  const query = bank.queries.find(item => item.relevant.includes(fact.id))!
  const corpus = { core: [fact], filler: [], queries: [query] }
  const learned: EngineRun = { engine: 'remember', store: 'raw', size: 1, embeddingProfile: 'asymmetric',
    results: [{ queryId: query.id, ranked: [fact.id], cosine: [0.8], nearest: [], elapsedMs: 0 }] }
  for (const row of packRuns(corpus, null, learned, { standing: true })) assert.deepEqual(row.kept, [fact.id])
})
