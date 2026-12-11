import type { BenchMemory } from './types.js'

const STANDING_LIMIT = 3

export function selectStandingFacts(facts: BenchMemory[], score: (fact: BenchMemory) => number, floor: number):
BenchMemory[] {
  return facts.map(fact => ({ fact, cosine: score(fact) }))
    .filter(({ cosine }) => Number.isFinite(cosine) && cosine >= floor)
    .sort((a, b) => b.cosine - a.cosine || a.fact.ageDays - b.fact.ageDays || a.fact.id.localeCompare(b.fact.id))
    .slice(0, STANDING_LIMIT).map(({ fact }) => fact)
}

export type StandingThreshold = { floor: number; lost: number; addedHarm: number; noiseRemoved: number }

export const chooseThreshold = (options: StandingThreshold[]): StandingThreshold =>
  [...options].sort((a, b) => a.lost - b.lost || a.addedHarm - b.addedHarm || b.noiseRemoved - a.noiseRemoved
    || a.floor - b.floor)[0]!
