import { createHash } from 'node:crypto'

import { MEMORY_ENTRY_CHARS, packMemorySection, type MemoryEntry } from '../../src/run/execute/memory-budget.js'
import { standingFactEntry } from '../../src/run/execute/standing-facts.js'
import type { BenchCorpus, BenchMemory, BenchQuery, EngineResult, EngineRun } from './types.js'
import { KEPT } from './score.js'

/**
 * What reaches the prompt: both engines' kept results put through the real
 * `packMemorySection` at each budget tier, as `retrieveRunRecall` does. A
 * learned entry whose record is a thought already recalled is skipped, as
 * `learnedShownByThoughts` skips it. `standing` adds the asking person's
 * standing facts, newest first, as `recallStandingFacts` hands them to the
 * same packer; without it the block is what recall delivered before them.
 */

/** A stable uuid for a benchmark memory, so references have their production length. */
export const memoryUuid = (id: string): string => {
  const hex = createHash('sha256').update(`recall-benchmark:${id}`).digest('hex')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`
}

export const BUDGET_TIERS = [240, 480, 900] as const

const thoughtEntry = (memory: BenchMemory): MemoryEntry =>
  ({ id: memory.id, text: memory.text, reference: `[memory ${memoryUuid(memory.id)}]` })
/** `buildLearnedContext`: a discovered descriptor renders as its descriptor and applicability. */
const learnedEntry = (memory: BenchMemory): MemoryEntry => ({ id: memory.id,
  text: `${memory.text.slice(0, 2000)} (applies: ${memory.about ? `About ${memory.about}.` : 'When it is relevant.'})`,
  reference: `[memory ${memoryUuid(`revision:${memory.id}`)}]` })

export type PackedQuery = {
  queryId: string; budget: number; tokens: number
  /** Memory ids the block holds, thoughts and learned entries together. */
  kept: string[]
  /** Kept entries whose text was cut to fit the per-entry cap. */
  truncated: number
}

export const packRuns = (corpus: BenchCorpus, thoughts: EngineRun | null, learned: EngineRun | null,
  options: { standing?: boolean; thoughtFloor?: number | null;
    thoughtFloorForResult?: (result: EngineResult | undefined) => number
    selectStanding?: (query: BenchQuery, facts: BenchMemory[]) => BenchMemory[] } = {}): PackedQuery[] => {
  const memories = new Map([...corpus.core, ...corpus.filler].map(memory => [memory.id, memory]))
  const facts = options.standing
    ? corpus.core.filter(memory => memory.standing).sort((a, b) => a.ageDays - b.ageDays) : []
  const thoughtResults = new Map((thoughts?.results ?? []).map(result => [result.queryId, result]))
  const learnedResults = new Map((learned?.results ?? []).map(result => [result.queryId, result]))
  const out: PackedQuery[] = []
  for (const query of corpus.queries) {
    const result = thoughtResults.get(query.id)
    const recalled = (result?.ranked ?? []).slice(0, KEPT)
    const shown = new Set(recalled)
    const discovered = (learnedResults.get(query.id)?.ranked ?? []).slice(0, KEPT).filter(id => !shown.has(id))
    const thoughtEntries = recalled.map((id, index) => {
      const entry = thoughtEntry(memories.get(id)!)
      const cosine = result?.cosine?.[index]
      return typeof cosine === 'number' && Number.isFinite(cosine) ? { ...entry, score: cosine } : entry
    })
    const learnedEntries = discovered.map(id => learnedEntry(memories.get(id)!))
    // retrieveRunRecall leaves a standing fact to its learned entry when both offer the same revision.
    const alreadyOffered = new Set([...recalled, ...discovered])
    const eligibleFacts = facts.filter(memory => !alreadyOffered.has(memory.id))
    const standing = (options.selectStanding?.(query, eligibleFacts) ?? eligibleFacts)
      .map(memory => ({ ...standingFactEntry({ id: memoryUuid(memory.id), content: memory.text }), id: memory.id }))
    const thoughtFloor = options.thoughtFloorForResult?.(result) ?? options.thoughtFloor ?? null
    for (const budget of BUDGET_TIERS) {
      const packed = packMemorySection({ budgetTokens: budget, cards: [], procedures: [],
        thoughts: thoughtEntries, learned: learnedEntries, standing, thoughtFloor })
      const kept = [...packed.selected.thoughts, ...packed.selected.learned]
      out.push({ queryId: query.id, budget, tokens: packed.tokens, kept: kept.map(entry => entry.id),
        truncated: kept.filter(entry => !packed.selected.completeThoughtIds?.includes(entry.id)
          && entry.text.trim().length + (entry.reference?.length ?? 0) + 1 > MEMORY_ENTRY_CHARS).length })
    }
  }
  return out
}

export type PackSummary = { budget: number
  answerable: { tokens: number; entries: number; hit: number; noiseShare: number; harmfulAny: number
    truncated: number }
  off: { tokens: number; entries: number }
  near: { tokens: number; entries: number } }

const mean = (values: readonly number[]): number =>
  values.length === 0 ? 0 : values.reduce((sum, value) => sum + value, 0) / values.length

export const summarisePack = (corpus: BenchCorpus, packed: readonly PackedQuery[]): PackSummary[] => {
  const queries = new Map(corpus.queries.map(query => [query.id, query]))
  return BUDGET_TIERS.map(budget => {
    const rows = packed.filter(row => row.budget === budget).map(row => ({ row, query: queries.get(row.queryId)! }))
    const answerable = rows.filter(({ query }) => query.relevant.length > 0 && query.style !== 'history')
    const noise = ({ row, query }: { row: PackedQuery; query: BenchQuery }): number => {
      const fine = new Set([...query.relevant, ...query.acceptable])
      return row.kept.filter(id => !fine.has(id)).length
    }
    const of = (style: 'off' | 'near') => {
      const items = rows.filter(({ query }) => query.style === style)
      return { tokens: mean(items.map(({ row }) => row.tokens)),
        entries: mean(items.map(({ row }) => row.kept.length)) }
    }
    const entries = answerable.reduce((sum, { row }) => sum + row.kept.length, 0)
    return { budget,
      answerable: {
        tokens: mean(answerable.map(({ row }) => row.tokens)),
        entries: mean(answerable.map(({ row }) => row.kept.length)),
        hit: mean(answerable.map(({ row, query }) => query.relevant.some(id => row.kept.includes(id)) ? 1 : 0)),
        noiseShare: entries === 0 ? 0 : answerable.reduce((sum, item) => sum + noise(item), 0) / entries,
        harmfulAny: mean(answerable.map(({ row, query }) => query.harmful.some(id => row.kept.includes(id)) ? 1 : 0)),
        truncated: entries === 0 ? 0 : answerable.reduce((sum, { row }) => sum + row.truncated, 0) / entries,
      },
      off: of('off'), near: of('near') }
  })
}
