import type { PackedQuery } from './pack.js'
import type { BenchMemory, BenchQuery, EngineRun } from './types.js'

type Observation = {
  query: BenchQuery
  kept: readonly string[]
  /** Ranked candidates supplied to the packer, when scoring a packed block. */
  searched?: readonly string[]
}

export type FamilyDiagnostic = {
  family: string
  queries: number
  labelledEvidence: number
  unavailableEvidence: number
  missedEvidence: number
  noiseEntries: number
  harmfulEntries: number
  entries: number
  emptyQueries: number
  unexpectedEmpty: number
  intentionalEmptyQueries: number
  intentionalEmpty: number
  searchEvidenceDropped: number
  evidenceAddedOutsideSearch: number
}

// These source families explicitly pair a general rule with an exception.
const EXCEPTION_FAMILIES = new Set(['friday-deploys', 'quiet-hours', 'intern-access'])

const queryFamily = (query: BenchQuery): string => {
  if (query.group === 'no-answer' || query.relevant.length === 0) return `empty/${query.style}`
  if (query.group === 'change') return `changed/${query.style}`
  if (new Set(query.relevant).size > 1) return 'multi-evidence'
  if (query.group === 'clue') return 'buried-clue'
  if (query.group === 'matrix') return 'look-alike-distractor'
  if (EXCEPTION_FAMILIES.has(query.id.split('/')[1]?.split('#')[0] ?? '')) return 'rule-exception'
  return query.harmful.length > 0 ? 'single-with-harmful-distractor' : 'other-single'
}

export const diagnoseFamilies = (store: readonly BenchMemory[], state: EngineRun['store'],
  observations: readonly Observation[]): FamilyDiagnostic[] => {
  const available = new Set(store.filter(memory => state === 'raw' || memory.supersededBy === null)
    .map(memory => memory.id))
  const totals = new Map<string, FamilyDiagnostic>()
  for (const { query, kept, searched } of observations) {
    const family = queryFamily(query)
    const row = totals.get(family) ?? {
      family, queries: 0, labelledEvidence: 0, unavailableEvidence: 0, missedEvidence: 0,
      entries: 0, noiseEntries: 0, harmfulEntries: 0, emptyQueries: 0, unexpectedEmpty: 0,
      intentionalEmptyQueries: 0, intentionalEmpty: 0, searchEvidenceDropped: 0, evidenceAddedOutsideSearch: 0,
    }
    const wanted = new Set(query.relevant)
    const fine = new Set([...wanted, ...query.acceptable])
    const harmful = new Set(query.harmful)
    const seen = new Set(kept)
    const search = searched && new Set(searched)
    row.queries++
    row.entries += kept.length
    row.noiseEntries += kept.filter(id => !fine.has(id)).length
    row.harmfulEntries += kept.filter(id => harmful.has(id)).length
    row.emptyQueries += Number(kept.length === 0)
    row.labelledEvidence += wanted.size
    let availableEvidence = 0
    for (const id of wanted) {
      if (!available.has(id)) {
        row.unavailableEvidence++
        continue
      }
      availableEvidence++
      if (!seen.has(id)) row.missedEvidence++
      if (search?.has(id) && !seen.has(id)) row.searchEvidenceDropped++
      if (search && !search.has(id) && seen.has(id)) row.evidenceAddedOutsideSearch++
    }
    if (wanted.size === 0) {
      row.intentionalEmptyQueries++
      if (kept.length === 0) row.intentionalEmpty++
    } else if (availableEvidence > 0 && kept.length === 0) {
      row.unexpectedEmpty++
    }
    totals.set(family, row)
  }
  return [...totals.values()].sort((a, b) => a.family.localeCompare(b.family))
}

/** Omit missing observations. An explicit ranked: [] is an observed empty search. */
export const observedSearches = (queries: readonly BenchQuery[], runs: readonly EngineRun[],
  kept: number): Observation[] => {
  const byEngine = runs.map(run => new Map(run.results.map(result => [result.queryId, result.ranked])))
  return queries.flatMap(query => {
    const rankings = byEngine.map(byId => byId.get(query.id))
    if (rankings.some(ranking => ranking === undefined)) return []
    return [{ query, kept: rankings.flatMap(ranking => ranking!.slice(0, kept)) }]
  })
}

export const observePacked = (searches: readonly Observation[], packed: readonly PackedQuery[],
  budget: number): Observation[] => {
  const byId = new Map(packed.filter(row => row.budget === budget).map(row => [row.queryId, row.kept]))
  return searches.flatMap(search => {
    const kept = byId.get(search.query.id)
    return kept ? [{ query: search.query, kept, searched: search.kept }] : []
  })
}
