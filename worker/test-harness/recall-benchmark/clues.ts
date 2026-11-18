import { cosine, type EmbeddingCache } from './embeddings.js'
import { BUDGET_TIERS, type PackedQuery } from './pack.js'
import { KEPT, quantile } from './score.js'
import type { BenchCorpus, EngineRun } from './types.js'

/**
 * Buried clues, scored on their own: a request a standing fact should change,
 * which never mentions the fact, in a store that also holds memories about the
 * request's own topic. Three places it can be lost are reported apart: the
 * extraction call never filed the fact, the search did not keep it, and the
 * memory block left it out. The block is scored twice: with what the search
 * kept alone, and with the person's standing facts read by key beside it
 * (`recallStandingFacts`), which is what a run's prompt carries.
 */

export type ClueSummary = {
  engine: EngineRun['engine']; store: EngineRun['store']; size: number
  count: number
  /** Questions whose fact the extraction call filed at all. */
  filed: number
  hit1: number
  hit5: number
  /** Questions whose fact the search alone put in the memory block, by budget tier. */
  searchedIntoBlock: Record<number, number>
  /** The same with the person's standing facts read by key: what the prompt carries. */
  inBlock: Record<number, number>
}

const share = <T>(items: readonly T[], test: (item: T) => boolean): number =>
  items.length === 0 ? 0 : items.filter(test).length / items.length

export const summariseClues = (corpus: BenchCorpus, run: EngineRun,
  packed: { searched: readonly PackedQuery[]; withStanding: readonly PackedQuery[] }): ClueSummary => {
  const stored = new Set(corpus.core.map(memory => memory.id))
  const results = new Map(run.results.map(result => [result.queryId, result.ranked.slice(0, KEPT)]))
  const queries = corpus.queries.filter(query => query.style === 'buried' && results.has(query.id))
  const rank = (queryId: string, fact: string): number => results.get(queryId)!.indexOf(fact)
  const blockShare = (rows: readonly PackedQuery[]): Record<number, number> =>
    Object.fromEntries(BUDGET_TIERS.map(budget => [budget, share(queries, query => rows.some(row =>
      row.budget === budget && row.queryId === query.id && row.kept.includes(query.relevant[0]!)))]))
  return {
    engine: run.engine, store: run.store, size: run.size, count: queries.length,
    filed: share(queries, query => stored.has(query.relevant[0]!)),
    hit1: share(queries, query => rank(query.id, query.relevant[0]!) === 0),
    hit5: share(queries, query => rank(query.id, query.relevant[0]!) >= 0),
    searchedIntoBlock: blockShare(packed.searched),
    inBlock: blockShare(packed.withStanding),
  }
}

export type CluePool = {
  count: number
  /** Median cosine of a filed fact to a question it should change. */
  cosineP50: number
  /** Ranked among the standing facts alone: the right one first, and in the top three. */
  first: number
  topThree: number
}

/**
 * What slots reserved for standing facts would find: each question ranked
 * against the filed facts only, by cosine, with no topical memory competing.
 * Nothing in recall does this; it sizes that design against the as-shipped one.
 */
export const cluePool = (corpus: BenchCorpus, cache: EmbeddingCache): CluePool => {
  const facts = corpus.core.filter(memory => memory.group === 'clue' && memory.id.endsWith('/fact'))
    .map(memory => ({ id: memory.id, vector: cache.get(cache.tagFor('thoughts', 'passage'), memory.text) }))
  const stored = new Set(facts.map(fact => fact.id))
  const ranks: number[] = []
  const cosines: number[] = []
  for (const query of corpus.queries.filter(item => item.style === 'buried' && stored.has(item.relevant[0]!))) {
    const vector = cache.get(cache.tagFor('thoughts', 'query'), query.text)
    const scored = facts.map(fact => ({ id: fact.id, score: cosine(vector, fact.vector) }))
      .sort((a, b) => b.score - a.score)
    const at = scored.findIndex(item => item.id === query.relevant[0])
    ranks.push(at)
    cosines.push(scored[at]!.score)
  }
  return { count: ranks.length, cosineP50: quantile(cosines, 0.5), first: share(ranks, at => at === 0),
    topThree: share(ranks, at => at < 3) }
}
