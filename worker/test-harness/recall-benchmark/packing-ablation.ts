import { createHash } from 'node:crypto'

import type { PackedQuery } from './pack.js'
import type { BenchQuery, EngineResult } from './types.js'

export const relativeThoughtFloor = (floor: number, result: EngineResult | undefined): number =>
  Math.max(floor, ...(result?.cosine.slice(0, 5) ?? [])
    .flatMap(cosine => cosine !== null && Number.isFinite(cosine) ? [cosine - 0.10] : []))

const clusterKey = (query: BenchQuery): string => {
  const key = query.id.split('#')[0]!
  return query.group === 'matrix' ? key.split('/').slice(0, 2).join('/') : key
}

export const partitionFor = (query: BenchQuery): 'development' | 'held-out' =>
  query.group === 'no-answer' || createHash('sha256').update(clusterKey(query)).digest()[0]! >= 128
    ? 'held-out' : 'development'

const familyFor = (query: BenchQuery): string => {
  if (query.group === 'no-answer') return `negative/${query.style}`
  if (query.group === 'change') return `lifecycle/${query.style}`
  if (query.group === 'matrix') return 'ambiguous/look-alike'
  if (query.group === 'clue') return 'buried'
  if (['single/friday-deploys', 'single/quiet-hours', 'single/intern-access'].includes(clusterKey(query))) {
    return 'ambiguous/rule-exception'
  }
  return 'other'
}

const empty = () => ({ evidence: 0, noise: 0, harms: 0, estimatedTokens: 0, emptyBlocks: 0 })
export type AblationDelta = {
  queries: number
  baseline: ReturnType<typeof empty>
  comparison: ReturnType<typeof empty>
  lost: Array<[string, string]>
  gained: Array<[string, string]>
  addedHarm: Array<[string, string]>
}

export function scoreAblation(queries: BenchQuery[], available: Set<string>, budget: number,
  baseline: PackedQuery[], comparison: PackedQuery[]): Record<string, AblationDelta> {
  const atBudget = (rows: PackedQuery[]) =>
    new Map(rows.filter(row => row.budget === budget).map(row => [row.queryId, row]))
  const original = atBudget(baseline)
  const changed = atBudget(comparison)
  const families: Record<string, AblationDelta> = {}
  for (const query of queries) {
    const before = original.get(query.id)
    const after = changed.get(query.id)
    if (!before || !after) throw new Error(`No matched packed observation for ${query.id}`)
    const key = familyFor(query)
    const row = families[key] ??= { queries: 0, baseline: empty(), comparison: empty(), lost: [],
      gained: [], addedHarm: [] }
    const relevant = new Set(query.relevant.filter(id => available.has(id)))
    const fine = new Set([...query.relevant, ...query.acceptable])
    const harmful = new Set(query.harmful)
    row.queries++
    for (const [kept, totals] of [[before, row.baseline], [after, row.comparison]] as const) {
      totals.evidence += [...new Set(kept.kept)].filter(id => relevant.has(id)).length
      totals.noise += kept.kept.filter(id => !fine.has(id)).length
      totals.harms += kept.kept.filter(id => harmful.has(id)).length
      totals.estimatedTokens += kept.tokens
      totals.emptyBlocks += Number(kept.kept.length === 0)
    }
    const beforeIds = new Set(before.kept)
    const afterIds = new Set(after.kept)
    for (const id of relevant) {
      if (beforeIds.has(id) && !afterIds.has(id)) row.lost.push([query.id, id])
      if (!beforeIds.has(id) && afterIds.has(id)) row.gained.push([query.id, id])
    }
    for (const id of harmful) {
      if (!beforeIds.has(id) && afterIds.has(id)) row.addedHarm.push([query.id, id])
    }
  }
  return families
}
