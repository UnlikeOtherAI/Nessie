import { SEARCH_KINDS, type SearchKind } from '@nessie/schemas'

import type { SearchHit } from './entity-search-types.js'
import { reciprocalRankScore } from './fusion.js'

export type KindPage = {
  kind: SearchKind
  /** This kind's admitted hits for the page, best first, already cut to the per-kind cap. */
  hits: SearchHit[]
}

export type MergedPage = {
  hits: SearchHit[]
  /** Kinds that lost admitted hits to the total limit, so they have more. */
  truncated: Set<SearchKind>
}

const kindOrder = new Map<SearchKind, number>(SEARCH_KINDS.map((kind, index) => [kind, index]))

/**
 * One ranked list across kinds. Scores from different kinds mean different
 * things, so nothing here compares them: a hit's place comes from its rank
 * within its own kind (the shared `1/(60 + rank)`), which interleaves the kinds
 * rank by rank. Exact matches lead. Ties fall to the kind's place in
 * `SEARCH_KINDS`, so the order is deterministic and a replay matches byte for
 * byte. Per-kind caps are applied by the caller before this runs.
 */
export const mergeKindPages = (pages: readonly KindPage[], limit: number): MergedPage => {
  const ranked = pages.flatMap((page) => page.hits.map((hit, index) => ({
    hit,
    index,
    kind: page.kind,
    score: reciprocalRankScore(index + 1),
  })))
  ranked.sort((left, right) =>
    Number(right.hit.exact) - Number(left.hit.exact)
    || right.score - left.score
    || (kindOrder.get(left.kind) ?? 0) - (kindOrder.get(right.kind) ?? 0)
    || left.index - right.index)
  const kept = ranked.slice(0, limit)
  const truncated = new Set(ranked.slice(limit).map((entry) => entry.kind))
  return { hits: kept.map((entry) => entry.hit), truncated }
}
