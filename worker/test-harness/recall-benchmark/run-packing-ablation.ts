import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { thoughtFloorFor } from '../../src/run/execute/memory-budget.js'
import { partitionFor, relativeThoughtFloor, scoreAblation } from './packing-ablation.js'
import { BUDGET_TIERS, packRuns, summarisePack } from './pack.js'
import type { BenchCorpus, EngineRun } from './types.js'

const [dir] = process.argv.slice(2)
if (!dir) throw new Error('Pass the frozen benchmark directory')
const load = <T>(name: string): T => JSON.parse(readFileSync(resolve(dir, name), 'utf8')) as T

const corpus = load<BenchCorpus>('corpus.json')
const model = load<{ model: string }>('embedding.json').model
const floor = thoughtFloorFor(model)
assert.equal(model, 'jina-embeddings-v3')
assert.equal(floor, 0.60)
assert.equal(corpus.queries.length, 341)
const native = load<Array<{ size: number; store: string; profile: string }>>('native-packing-comparison.json')
const rows = []
for (const size of [300, 1000]) {
  for (const store of ['raw', 'resolved'] as const) {
    const run = load<EngineRun>(`runs/thoughts-${store}-${size}.json`)
    assert.equal(run.size, size)
    assert.equal(run.store, store)
    assert.equal(run.engine, 'thoughts')
    assert.equal(run.results.length, corpus.queries.length)
    assert.deepEqual(new Set(run.results.map(result => result.queryId)), new Set(corpus.queries.map(query => query.id)))
    const available = new Set([...corpus.core, ...corpus.filler.slice(0, size - corpus.core.length)]
      .filter(memory => store === 'raw' || memory.supersededBy === null).map(memory => memory.id))
    for (const result of run.results) assert.ok(result.ranked.every(id => available.has(id)))
    assert.equal(run.standing?.count, corpus.core.filter(memory => memory.standing).length)
    const production = { standing: true, thoughtFloor: floor }
    const baseline = packRuns(corpus, run, null, production)
    assert.deepEqual(summarisePack(corpus, baseline),
      native.filter(row => row.size === size && row.store === store && row.profile === 'model-floor')
        .map(({ size: _size, store: _store, profile: _profile, ...row }) => row))
    const comparisons = {
      margin: packRuns(corpus, run, null, { ...production,
        thoughtFloorForResult: result => relativeThoughtFloor(floor, result) }),
      'top-three': packRuns(corpus, { ...run, results: run.results.map(result => ({
        ...result, ranked: result.ranked.slice(0, 3), cosine: result.cosine.slice(0, 3),
      })) }, null, production),
      'no-standing': packRuns(corpus, run, null, { ...production, standing: false }),
    }
    for (const partition of ['development', 'held-out']) {
      const queries = corpus.queries.filter(query => partitionFor(query) === partition)
      for (const budget of BUDGET_TIERS) {
        for (const [policy, comparison] of Object.entries(comparisons)) {
          rows.push({ size, store, partition, budget, policy,
            families: scoreAblation(queries, available, budget, baseline, comparison) })
        }
      }
    }
  }
}
process.stdout.write(JSON.stringify({ model, rows }) + '\n')
