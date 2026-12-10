import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { thoughtFloorFor } from '../../src/run/execute/memory-budget.js'
import { cosine, EmbeddingCache } from './embeddings.js'
import { packRuns, type PackedQuery } from './pack.js'
import { partitionFor, scoreAblation } from './packing-ablation.js'
import { KEPT } from './score.js'
import { chooseThreshold, selectStandingFacts } from './standing-selector.js'
import type { BenchCorpus, EngineRun } from './types.js'

const [dir] = process.argv.slice(2)
if (!dir) throw new Error('Pass the frozen benchmark directory')
const load = <T>(name: string): T => JSON.parse(readFileSync(resolve(dir, name), 'utf8')) as T
const source = load<BenchCorpus>('corpus.json')
const manifest = load<{ model: string; asymmetric: boolean; file: string }>('embedding.json')
assert.equal(source.queries.length, 341)
assert.equal(manifest.model, 'jina-embeddings-v3')
const floor = thoughtFloorFor(manifest.model)
assert.equal(floor, 0.60)
const cache = new EmbeddingCache(resolve(dir, manifest.file), manifest.asymmetric, null)
const budget = 480
const thresholdGrid = [0.45, 0.50, 0.55, 0.60]
const production = { standing: true, thoughtFloor: floor }
const stores = (['raw', 'resolved'] as const).map(state => {
  const original = load<EngineRun>(`runs/thoughts-${state}-1000.json`)
  assert.equal(original.engine, 'thoughts')
  assert.equal(original.size, 1000)
  assert.equal(original.store, state)
  assert.equal(original.results.length, source.queries.length)
  assert.deepEqual(new Set(original.results.map(result => result.queryId)), new Set(source.queries.map(query => query.id)))
  const core = source.core.filter(memory => state === 'raw' || memory.supersededBy === null)
  const available = new Set(core.map(memory => memory.id))
  const factIds = new Set(core.filter(memory => memory.standing).map(memory => memory.id))
  assert.equal(original.standing?.count, factIds.size)
  const ranked = original.results.map(result => {
    const positions = result.ranked.slice(0, KEPT).flatMap((id, i) => available.has(id) ? [i] : [])
    return { ...result, ranked: positions.map(i => result.ranked[i]!),
      cosine: positions.map(i => result.cosine[i] ?? null), nearest: [],
      ...(result.lexical ? { lexical: positions.map(i => result.lexical![i]!) } : {}) }
  })
  return { original, matched: { ...original, results: ranked }, core, available, factIds }
})

const split = (partition: 'development' | 'held-out') => source.queries.filter(query => partitionFor(query) === partition)
const atBudget = (rows: PackedQuery[]) =>
  new Map(rows.filter(row => row.budget === budget).map(row => [row.queryId, row]))

function compare(partition: 'development' | 'held-out', threshold: number, controls: boolean) {
  const queries = split(partition)
  return stores.map(({ original, matched, core, available, factIds }) => {
    const corpus = { ...source, queries, core, filler: [] }
    const baseline = packRuns(corpus, matched, null, production)
    const selector = packRuns(corpus, matched, null, { ...production,
      selectStanding: (query, facts) => {
        if (facts.length === 0) return []
        const vector = cache.get('none', query.text)
        return selectStandingFacts(facts, fact => cosine(vector, cache.get('none', fact.text)), threshold)
      } })
    const arms = { selector, ...(controls ? {
      abstain: packRuns(corpus, matched, null, { ...production, standing: false }),
      reference: packRuns({ ...source, queries }, original, null, production),
    } : {}) }
    const base = atBudget(baseline)
    const byQuery = new Map(matched.results.map(row => [row.queryId, new Set(row.ranked)]))
    const reports = Object.fromEntries(Object.entries(arms).map(([arm, comparison]) => {
      const families = scoreAblation(queries, available, budget, baseline, comparison)
      const scored = atBudget(comparison)
      const ledger = controls ? queries.map(query => {
        const before = base.get(query.id)!
        const after = scored.get(query.id)!
        const ranked = byQuery.get(query.id)!
        const labels = new Set([...query.relevant, ...query.acceptable])
        const classify = (row: PackedQuery) => ({
          relevant: row.kept.filter(id => query.relevant.includes(id) && available.has(id)),
          harmful: row.kept.filter(id => query.harmful.includes(id)),
          noise: row.kept.filter(id => !labels.has(id)),
          standing: row.kept.filter(id => factIds.has(id) && !ranked.has(id)),
          empty: row.kept.length === 0,
          estimatedTokens: row.tokens,
        })
        const a = classify(before)
        const b = classify(after)
        return { id: query.id, group: query.group, style: query.style,
          labels: query.group === 'no-answer' ? 'no-answer' : query.relevant.length ? 'labelled' : 'unlabelled',
          unavailableEvidence: [...new Set(query.relevant)].filter(id => !available.has(id)),
          baseline: a, comparison: b,
          difference: { evidence: new Set(b.relevant).size - new Set(a.relevant).size,
            noise: b.noise.length - a.noise.length, harmful: b.harmful.length - a.harmful.length } }
      }) : undefined
      return [arm, { families, ledger }]
    }))
    return { store: original.store, missingObservations: 0, reports }
  })
}

const development = thresholdGrid.map(threshold => {
  const rows = compare('development', threshold, false).flatMap(run => Object.values(run.reports.selector!.families))
  return { floor: threshold, lost: rows.reduce((sum, row) => sum + row.lost.length, 0),
    addedHarm: rows.reduce((sum, row) => sum + row.addedHarm.length, 0),
    noiseRemoved: rows.reduce((sum, row) => sum + row.baseline.noise - row.comparison.noise, 0) }
})
const selected = chooseThreshold(development)
process.stdout.write(JSON.stringify({ budget, development, selected, reserved: compare('held-out', selected.floor, true) }) + '\n')
