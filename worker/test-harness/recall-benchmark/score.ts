import type { BenchCorpus, BenchQuery, EngineResult, EngineRun } from './types.js'

/**
 * Scoring. One number per question a person would ask of recall: did the
 * memory the run needs come back, how much came back that it does not need,
 * and did a wrong answer (another client's rule, a replaced process) come
 * with it or ahead of it.
 */

/** Automatic recall keeps this many (`MAX_MEMORY_RESULTS`). */
export const KEPT = 5

export type QueryScore = {
  queryId: string
  returned: number
  /** 1-based rank of the first memory the question wants, within what was kept. */
  firstRelevant: number | null
  /** Kept memories that are neither wanted nor harmlessly related. */
  noise: number
  harmful: number
  /** A wrong answer outranks the right one, or stands in for it. */
  wrongFirst: boolean
}

export const scoreQuery = (query: BenchQuery, ranked: readonly string[], kept = KEPT): QueryScore => {
  const top = ranked.slice(0, kept)
  const relevant = new Set(query.relevant)
  const fine = new Set([...query.relevant, ...query.acceptable])
  const harmful = new Set(query.harmful)
  const firstRelevant = top.findIndex(id => relevant.has(id))
  const firstHarmful = top.findIndex(id => harmful.has(id))
  return {
    queryId: query.id, returned: top.length,
    firstRelevant: firstRelevant < 0 ? null : firstRelevant + 1,
    noise: top.filter(id => !fine.has(id)).length,
    harmful: top.filter(id => harmful.has(id)).length,
    wrongFirst: firstHarmful >= 0 && (firstRelevant < 0 || firstHarmful < firstRelevant),
  }
}

const mean = (values: readonly number[]): number =>
  values.length === 0 ? 0 : values.reduce((sum, value) => sum + value, 0) / values.length
const share = <T>(items: readonly T[], test: (item: T) => boolean): number =>
  items.length === 0 ? 0 : items.filter(test).length / items.length

export type RunSummary = {
  engine: EngineRun['engine']; store: EngineRun['store']; size: number
  /** Questions a stored memory answers, history questions aside. */
  answerable: { count: number; hit1: number; hit3: number; hit5: number; mrr: number
    noise: number; returned: number; harmfulAny: number; wrongFirst: number }
  byStyle: Record<string, { count: number; hit5: number; hit1: number }>
  byGroup: Record<string, { count: number; hit5: number; hit1: number; noise: number; harmfulAny: number }>
  /** Prompts nothing answers: what recall returned anyway. */
  noAnswer: Record<'off' | 'near', { count: number; returned: number; any: number }>
  /** Questions about a process that changed: did a replaced version come back, and ahead of the current one. */
  changed: { count: number; hit5: number; staleAny: number; staleFirst: number }
  history: { count: number; allVersions: number; anyOlder: number }
  latencyMs: { p50: number; p95: number }
}

const percentile = (values: readonly number[], p: number): number => {
  if (values.length === 0) return 0
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))]!
}

export const summarise = (corpus: BenchCorpus, run: EngineRun, kept = KEPT): RunSummary => {
  const byId = new Map(run.results.map(result => [result.queryId, result]))
  const scored = corpus.queries.flatMap(query => {
    const result = byId.get(query.id)
    return result ? [{ query, result, score: scoreQuery(query, result.ranked, kept) }] : []
  })
  const answerable = scored.filter(item => item.query.relevant.length > 0 && item.query.style !== 'history')
  const hit = (items: typeof scored, depth: number): number =>
    share(items, item => item.score.firstRelevant !== null && item.score.firstRelevant <= depth)
  const group = <K extends string>(items: typeof scored, key: (item: (typeof scored)[number]) => K) => {
    const groups = new Map<K, typeof scored>()
    for (const item of items) groups.set(key(item), [...groups.get(key(item)) ?? [], item])
    return groups
  }
  const noAnswer = (style: 'off' | 'near') => {
    const items = scored.filter(item => item.query.style === style)
    return { count: items.length, returned: mean(items.map(item => item.score.returned)),
      any: share(items, item => item.score.returned > 0) }
  }
  const changed = answerable.filter(item => item.query.group === 'change')
  const history = scored.filter(item => item.query.style === 'history')
  return {
    engine: run.engine, store: run.store, size: run.size,
    answerable: { count: answerable.length, hit1: hit(answerable, 1), hit3: hit(answerable, 3),
      hit5: hit(answerable, 5),
      mrr: mean(answerable.map(item => item.score.firstRelevant ? 1 / item.score.firstRelevant : 0)),
      noise: mean(answerable.map(item => item.score.noise)),
      returned: mean(answerable.map(item => item.score.returned)),
      harmfulAny: share(answerable, item => item.score.harmful > 0),
      wrongFirst: share(answerable, item => item.score.wrongFirst) },
    byStyle: Object.fromEntries([...group(answerable, item => item.query.style)].map(([style, items]) =>
      [style, { count: items.length, hit5: hit(items, 5), hit1: hit(items, 1) }])),
    byGroup: Object.fromEntries([...group(answerable, item => item.query.group)].map(([name, items]) =>
      [name, { count: items.length, hit5: hit(items, 5), hit1: hit(items, 1),
        noise: mean(items.map(item => item.score.noise)), harmfulAny: share(items, item => item.score.harmful > 0) }])),
    noAnswer: { off: noAnswer('off'), near: noAnswer('near') },
    changed: { count: changed.length, hit5: hit(changed, 5), staleAny: share(changed, item => item.score.harmful > 0),
      staleFirst: share(changed, item => item.score.wrongFirst) },
    history: { count: history.length,
      allVersions: share(history, item =>
        item.query.relevant.every(id => item.result.ranked.slice(0, kept).includes(id))),
      anyOlder: share(history, item => item.query.relevant.slice(0, -1)
        .some(id => item.result.ranked.slice(0, kept).includes(id))) },
    latencyMs: { p50: percentile(run.results.map(result => result.elapsedMs), 0.5),
      p95: percentile(run.results.map(result => result.elapsedMs), 0.95) },
  }
}

export type CosineFacts = {
  /** Cosine of the best wanted memory, per answerable question; null when it is not among the nearest thirty. */
  relevant: Array<number | null>
  /** Cosine of the nearest memory of any kind, per prompt nothing answers. */
  offTop: number[]
  nearTop: number[]
}

export const cosineFacts = (corpus: BenchCorpus, run: EngineRun): CosineFacts => {
  const byId = new Map(run.results.map(result => [result.queryId, result]))
  const facts: CosineFacts = { relevant: [], offTop: [], nearTop: [] }
  for (const query of corpus.queries) {
    const result = byId.get(query.id)
    if (!result) continue
    if (query.style === 'off') facts.offTop.push(result.nearest[0]?.cosine ?? 0)
    else if (query.style === 'near') facts.nearTop.push(result.nearest[0]?.cosine ?? 0)
    else if (query.style !== 'history') {
      const wanted = new Set(query.relevant)
      facts.relevant.push(result.nearest.find(item => wanted.has(item.id))?.cosine ?? null)
    }
  }
  return facts
}

/**
 * What recall would return under a policy the engines do not have: order by
 * cosine alone, keep at most `kept`, drop anything under `floor`, and drop
 * anything more than `margin` below the best match.
 */
export const policyRanking = (result: EngineResult, policy: { floor: number; margin: number | null },
  kept = KEPT): string[] => {
  const best = result.nearest[0]?.cosine ?? 0
  return result.nearest.filter(item => item.cosine >= policy.floor
    && (policy.margin === null || item.cosine >= best - policy.margin)).slice(0, kept).map(item => item.id)
}

export type PolicyRow = { floor: number; margin: number | null; hit1: number; hit5: number; noise: number
  harmfulAny: number; offReturned: number; offAny: number; nearReturned: number; nearAny: number }

export const policySweep = (corpus: BenchCorpus, run: EngineRun,
  policies: ReadonlyArray<{ floor: number; margin: number | null }>): PolicyRow[] => policies.map(policy => {
  const ranked: EngineRun = { ...run, results: run.results.map(result =>
    ({ ...result, ranked: policyRanking(result, policy) })) }
  const summary = summarise(corpus, ranked)
  return { ...policy, hit1: summary.answerable.hit1, hit5: summary.answerable.hit5, noise: summary.answerable.noise,
    harmfulAny: summary.answerable.harmfulAny, offReturned: summary.noAnswer.off.returned,
    offAny: summary.noAnswer.off.any, nearReturned: summary.noAnswer.near.returned, nearAny: summary.noAnswer.near.any }
})

export const quantile = percentile
