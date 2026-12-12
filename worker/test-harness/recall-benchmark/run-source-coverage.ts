import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { thoughtFloorFor } from '../../src/run/execute/memory-budget.js'
import { BUDGET_TIERS, packRuns, summarisePack, type PackSummary } from './pack.js'
import { KEPT } from './score.js'
import type { BenchCorpus, EngineRun } from './types.js'

const [directory] = process.argv.slice(2)
if (!directory) throw new Error('Pass the frozen benchmark directory.')
const load = <T>(file: string): T => JSON.parse(readFileSync(resolve(directory, file), 'utf8')) as T
const corpus = load<BenchCorpus>('corpus.json')
const floor = thoughtFloorFor(load<{ model: string }>('embedding.json').model)
assert.equal(floor, 0.60)
const standing = new Set(corpus.core.filter(memory => memory.standing).map(memory => memory.id))
const reference = load<{ packs: Array<{ size: number; store: string; modelFloor: {
  threshold: number; tiers: PackSummary[] } }> }>('report.json')
const current = corpus.queries.filter(query => query.relevant.length && query.style !== 'history')
assert.equal(current.length, 265)
assert.ok(current.every(query => query.relevant.length === 1))
const ids = new Set(corpus.queries.map(query => query.id))

const replay = (size: number, store: EngineRun['store']) => {
  const readRun = (engine: 'thoughts' | 'remember') => {
    const run = load<EngineRun>(`runs/${engine}-${store}-${size}.json`)
    assert.deepEqual([run.engine, run.store, run.size], [engine, store, size])
    assert.equal(run.results.length, ids.size)
    const ranking = new Map(run.results.map(result => [result.queryId, result.ranked]))
    assert.deepEqual(new Set(ranking.keys()), ids)
    return { run, ranking }
  }
  const native = readRun('thoughts')
  const learned = readRun('remember')
  assert.equal(native.run.standing?.count, standing.size)
  const blocks = packRuns(corpus, native.run, learned.run, { standing: true, thoughtFloor: floor })
  const previous = reference.packs.find(row => row.size === size && row.store === store)
  assert.equal(previous?.modelFloor.threshold, floor)
  assert.deepEqual(summarisePack(corpus, blocks), previous.modelFloor.tiers)

  return BUDGET_TIERS.map(budget => {
    const kept = new Map(blocks.filter(row => row.budget === budget).map(row => [row.queryId, row.kept]))
    const counts = { rankedAndPacked: 0, standingOnlyAndPacked: 0, rankedOmitted: 0,
      standingOnlyOmitted: 0, absentFromBothAndStanding: 0 }
    const missed: Array<{ query: string; stage: string; group: string; target: string }> = []
    for (const query of current) {
      const target = query.relevant[0]!
      const ranked = [native, learned].some(engine => engine.ranking.get(query.id)!.slice(0, KEPT).includes(target))
      const packed = kept.get(query.id)!.includes(target)
      const keyed = standing.has(target)
      assert.ok(!packed || ranked || keyed)
      let stage: keyof typeof counts
      if (ranked) stage = packed ? 'rankedAndPacked' : 'rankedOmitted'
      else if (keyed) stage = packed ? 'standingOnlyAndPacked' : 'standingOnlyOmitted'
      else stage = 'absentFromBothAndStanding'
      counts[stage]++
      if (!packed) missed.push({ query: query.id, group: query.group, target, stage })
    }
    assert.equal(Object.values(counts).reduce((sum, count) => sum + count, 0), current.length)
    return { size, store, budget, counts, missed }
  })
}

const results = [300, 1000].flatMap(size => (['raw', 'resolved'] as const).flatMap(store => replay(size, store)))
process.stdout.write(JSON.stringify({ questions: current.length, keptPerEngine: KEPT, standingFacts: standing.size,
  results }) + '\n')
