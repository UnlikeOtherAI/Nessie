import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { gateRecall, RECALL_GATE_DEPTH, RECALL_GATE_MINIMUM_PROBABILITY, selectJudgedRecall } from '@nessie/memory'
import { createLedgerDecisionClient } from '@nessie/runtime'

import { thoughtFloorFor } from '../../src/run/execute/memory-budget.js'
import { learnedEntry, thoughtEntry } from './pack.js'
import { KEPT, quantile, summarise, type RunSummary } from './score.js'
import type { BenchCorpus, EngineResult, EngineRun } from './types.js'

/**
 * The relevance judge over the engines' own results
 * (docs/testing/memory-recall-benchmark.md → "The relevance judge"). `judge`
 * asks the real `gateRecall` about the candidates each stored engine run
 * returned, on the installation's Jev route, and keeps every probability
 * beside the run. Scoring then applies the real `selectJudgedRecall` at any
 * bar with no further call.
 */

export type JudgedResult = {
  queryId: string
  /** What the judge was asked about, in the engine's rank order, with its answer when it gave one. */
  candidates: Array<{ id: string; related: number | null; unrelated: number | null }>
  /** False when Jev did not answer in time or failed: recall then keeps the engine's first five. */
  answered: boolean
  elapsedMs: number
}

export type JudgedRun = Pick<EngineRun, 'engine' | 'size' | 'store'> & { depth: number; results: JudgedResult[] }

/**
 * The candidates automatic recall would hand the judge: twice what it keeps,
 * of the thoughts its floor keeps (`thoughtsAboveFloor`) or the memory
 * service's ranking as it came.
 */
export const judgeCandidates = (run: EngineRun, result: EngineResult, thoughtFloor: number | null): string[] =>
  (run.engine === 'thoughts'
    ? result.ranked.filter((_id, index) => {
      const cosine = result.cosine[index]
      return thoughtFloor === null || cosine === null || cosine === undefined || cosine >= thoughtFloor
    })
    : result.ranked).slice(0, KEPT * RECALL_GATE_DEPTH)

const judgedPath = (out: string, run: Pick<EngineRun, 'engine' | 'size' | 'store'>): string =>
  resolve(out, 'judged', `${run.engine}-${run.store}-${run.size}.json`)

export const judgeRuns = async (out: string, corpus: BenchCorpus, input: {
  apiKey: string
  baseUrl: string
  concurrency: number
  embeddingModel: string
  sizes: readonly number[]
  stores: ReadonlyArray<EngineRun['store']>
  /** How long Jev is waited on; recall's own limit unless the run is measuring latency. */
  timeoutMs?: number
}): Promise<void> => {
  const client = createLedgerDecisionClient({ apiKey: input.apiKey, baseUrl: input.baseUrl })
  const memories = new Map([...corpus.core, ...corpus.filler].map(memory => [memory.id, memory]))
  const queries = new Map(corpus.queries.map(query => [query.id, query]))
  const floor = thoughtFloorFor(input.embeddingModel)
  mkdirSync(resolve(out, 'judged'), { recursive: true })
  const runs = readdirSync(resolve(out, 'runs')).filter(name => name.endsWith('.json'))
    .map(name => JSON.parse(readFileSync(resolve(out, 'runs', name), 'utf8')) as EngineRun)
    .filter(run => run.engine !== 'remember-text' && input.sizes.includes(run.size) && input.stores.includes(run.store))
  for (const run of runs) {
    // A finished run is kept: judging is the one stage that costs a call per prompt.
    if (existsSync(judgedPath(out, run))) continue
    const started = Date.now()
    const results: JudgedResult[] = []
    const pending = [...run.results]
    const worker = async (): Promise<void> => {
      for (let result = pending.shift(); result; result = pending.shift()) {
        const ids = judgeCandidates(run, result, floor)
        const asked = Date.now()
        const judgement = await gateRecall(client, {
          before: [],
          candidates: ids.map(id => ({ id,
            text: (run.engine === 'thoughts' ? thoughtEntry : learnedEntry)(memories.get(id)!).text })),
          request: queries.get(result.queryId)!.text,
        }, { actorId: 'recall-benchmark', organizationId: 'recall-benchmark' }, input.timeoutMs)
        results.push({
          answered: judgement !== null || ids.length === 0,
          candidates: ids.map(id => ({ id, related: judgement?.get(id)?.related ?? null,
            unrelated: judgement?.get(id)?.unrelated ?? null })),
          elapsedMs: ids.length === 0 ? 0 : Date.now() - asked,
          queryId: result.queryId,
        })
      }
    }
    await Promise.all(Array.from({ length: input.concurrency }, worker))
    const judged: JudgedRun = {
      depth: RECALL_GATE_DEPTH, engine: run.engine, results, size: run.size, store: run.store,
    }
    writeFileSync(judgedPath(out, run), JSON.stringify(judged))
    console.log(`judged ${run.engine} ${run.store} at ${run.size}: ${results.length} prompts, `
      + `${results.filter(result => !result.answered).length} unanswered, in `
      + `${Math.round((Date.now() - started) / 1000)}s`)
  }
}

export const loadJudgedRuns = (out: string): JudgedRun[] => {
  const dir = resolve(out, 'judged')
  return (existsSync(dir) ? readdirSync(dir) : []).filter(name => name.endsWith('.json'))
    .map(name => JSON.parse(readFileSync(resolve(dir, name), 'utf8')) as JudgedRun)
    .sort((a, b) => a.engine.localeCompare(b.engine) || a.store.localeCompare(b.store) || a.size - b.size)
}

/** The bars a judged run is scored at; null is the same candidates with no judge. */
export const JUDGE_BARS = [null, 0.8, RECALL_GATE_MINIMUM_PROBABILITY, 0.95] as const

export type JudgedSummary = {
  engine: string; store: string; size: number
  /** Share of prompts with candidates that Jev answered. */
  answered: number
  latencyMs: { p50: number; p95: number }
  bars: Array<{ bar: number | null; summary: RunSummary }>
}

/** What recall keeps of a judged run at one bar, as an engine run the scorer reads. */
const keptAt = (judged: JudgedRun, bar: number | null): EngineRun => ({
  embeddingProfile: 'judged', engine: judged.engine, size: judged.size, store: judged.store,
  results: judged.results.map(result => {
    const judgement = bar === null || !result.answered ? null
      : new Map(result.candidates.map(candidate =>
        [candidate.id, { related: candidate.related ?? 0, unrelated: candidate.unrelated ?? 0 }]))
    return { cosine: [], elapsedMs: result.elapsedMs, nearest: [], queryId: result.queryId,
      ranked: selectJudgedRecall(result.candidates, judgement, KEPT, bar ?? undefined).map(candidate => candidate.id) }
  }),
})

export const summariseJudged = (corpus: BenchCorpus, judged: JudgedRun): JudgedSummary => {
  const asked = judged.results.filter(result => result.candidates.length > 0)
  return {
    answered: asked.length === 0 ? 0 : asked.filter(result => result.answered).length / asked.length,
    bars: JUDGE_BARS.map(bar => ({ bar, summary: summarise(corpus, keptAt(judged, bar)) })),
    engine: judged.engine,
    latencyMs: { p50: quantile(asked.map(result => result.elapsedMs), 0.5),
      p95: quantile(asked.map(result => result.elapsedMs), 0.95) },
    size: judged.size,
    store: judged.store,
  }
}
