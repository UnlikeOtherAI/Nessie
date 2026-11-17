import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

// A pure module: its only imports are types, so loading the corpus pulls in nothing of the worker.
import { STANDING_FACT_KINDS } from '../../src/run/execute/standing-facts.js'
import { buildFiller } from './filler.js'
import type { BenchCorpus, BenchMemory, BenchQuery, ClueText, QueryStyle } from './types.js'

/**
 * The labelled corpus: four hand-written sets under `corpus/` and generated
 * filler. Labels are written once here, so both engines are scored against the
 * same answers.
 */

const here = dirname(fileURLToPath(import.meta.url))
const load = <T>(name: string): T => JSON.parse(readFileSync(resolve(here, 'corpus', name), 'utf8')) as T

type Matrix = { topics: Array<{ id: string; entities: Array<{
  key: string; name: string; text: string; q: Array<[QueryStyle, string]> }> }> }
type Changes = { chains: Array<{ id: string; change: string; about: string
  versions: Array<{ ageDays: number; text: string }>; q: Array<[QueryStyle, string]> }> }
type Singles = { families: Array<{ id: string; memories: Array<{ key: string; text: string }>
  q: Array<{ style: QueryStyle; text: string; relevant: string[]; acceptable?: string[]; harmful?: string[] }> }> }
type NoAnswer = { off: string[]; near: string[] }
type Clues = { clues: Array<{ id: string; filed: Record<ClueText, { text: string; kind: string } | null>
  alsoFine?: string[]; distractors: string[]; q: string[] }> }
const STANDING_KINDS = new Set<string>(STANDING_FACT_KINDS)

/** A stable age between 5 and 300 days for a labelled memory that names none. */
const ageOf = (id: string): number => {
  let hash = 0
  for (const char of id) hash = (hash * 31 + char.charCodeAt(0)) >>> 0
  return 5 + (hash % 296)
}

const matrix = (): { memories: BenchMemory[]; queries: BenchQuery[] } => {
  const { topics } = load<Matrix>('matrix.json')
  const memories: BenchMemory[] = []
  const queries: BenchQuery[] = []
  const idOf = (topic: string, key: string) => `matrix/${topic}/${key}`
  for (const topic of topics) {
    for (const entity of topic.entities) {
      const id = idOf(topic.id, entity.key)
      memories.push({ id, group: 'matrix', family: topic.id, text: entity.text, about: entity.name,
        ageDays: ageOf(id), supersededBy: null, near: false })
      entity.q.forEach(([style, text], index) => queries.push({
        id: `${id}#${index}`, group: 'matrix', style, text,
        relevant: [id],
        // The same entity in another topic is related; another entity in this topic is the wrong answer.
        acceptable: topics.filter(other => other.id !== topic.id && other.entities.some(e => e.key === entity.key))
          .map(other => idOf(other.id, entity.key)),
        harmful: topic.entities.filter(other => other.key !== entity.key).map(other => idOf(topic.id, other.key)),
      }))
    }
  }
  return { memories, queries }
}

const changes = (): { memories: BenchMemory[]; queries: BenchQuery[] } => {
  const { chains } = load<Changes>('changes.json')
  const memories: BenchMemory[] = []
  const queries: BenchQuery[] = []
  for (const chain of chains) {
    const ids = chain.versions.map((_, index) => `change/${chain.id}/v${index + 1}`)
    chain.versions.forEach((version, index) => memories.push({
      id: ids[index]!, group: 'change', family: chain.id, text: version.text, about: chain.about,
      ageDays: version.ageDays, supersededBy: ids[index + 1] ?? null, near: false }))
    const latest = ids.at(-1)!
    chain.q.forEach(([style, text], index) => queries.push({
      id: `change/${chain.id}#${index}`, group: 'change', style, text,
      relevant: style === 'history' ? ids : [latest], acceptable: [],
      harmful: style === 'history' ? [] : ids.slice(0, -1),
    }))
  }
  return { memories, queries }
}

const singles = (): { memories: BenchMemory[]; queries: BenchQuery[] } => {
  const { families } = load<Singles>('singles.json')
  const memories: BenchMemory[] = []
  const queries: BenchQuery[] = []
  for (const family of families) {
    const idOf = (key: string) => `single/${family.id}/${key}`
    for (const memory of family.memories) memories.push({ id: idOf(memory.key), group: 'single', family: family.id,
      text: memory.text, about: null, ageDays: ageOf(idOf(memory.key)), supersededBy: null, near: false })
    family.q.forEach((query, index) => queries.push({
      id: `single/${family.id}#${index}`, group: 'single', style: query.style, text: query.text,
      relevant: query.relevant.map(idOf), acceptable: (query.acceptable ?? []).map(idOf),
      harmful: (query.harmful ?? []).map(idOf),
    }))
  }
  return { memories, queries }
}

/**
 * Buried clues: one standing fact per clue, as the extraction call wrote it
 * under the chosen wording, beside memories about its questions' own topics.
 * A wording that filed no memory of the fact leaves its questions unanswerable,
 * which is the result.
 */
const clues = (wording: ClueText): { memories: BenchMemory[]; queries: BenchQuery[] } => {
  const { clues: all } = load<Clues>('clues.json')
  const factId = (id: string) => `clue/${id}/fact`
  const memory = (id: string, family: string, text: string, about: string | null): BenchMemory =>
    ({ id, group: 'clue', family, text, about, ageDays: ageOf(id), supersededBy: null, near: false })
  const memories = all.flatMap((clue) => {
    const fact = clue.filed[wording]
    return [
      ...(fact ? [{ ...memory(factId(clue.id), clue.id, fact.text, 'the person asking'),
        standing: STANDING_KINDS.has(fact.kind) }] : []),
      ...clue.distractors.map((text, index) => memory(`clue/${clue.id}/d${index + 1}`, clue.id, text, null)),
    ]
  })
  const stored = new Set(memories.map(item => item.id))
  const queries = all.flatMap(clue => clue.q.map((text, index): BenchQuery => ({
    id: `clue/${clue.id}#${index}`, group: 'clue', style: 'buried', text, relevant: [factId(clue.id)],
    acceptable: (clue.alsoFine ?? []).map(factId).filter(id => stored.has(id)), harmful: [] })))
  return { memories, queries }
}

const noAnswer = (): BenchQuery[] => {
  const prompts = load<NoAnswer>('no-answer.json')
  const of = (style: 'off' | 'near', texts: string[]): BenchQuery[] => texts.map((text, index) => ({
    id: `no-answer/${style}#${index}`, group: 'no-answer', style, text, relevant: [], acceptable: [], harmful: [] }))
  return [...of('off', prompts.off), ...of('near', prompts.near)]
}

export const buildCorpus = (fillerCount: number, clueText: ClueText = 'own'): BenchCorpus => {
  const sets = [matrix(), changes(), singles(), clues(clueText)]
  const core = sets.flatMap(set => set.memories)
  const queries = [...sets.flatMap(set => set.queries), ...noAnswer()]
  const known = new Set(core.map(memory => memory.id))
  for (const query of queries) for (const id of [...query.relevant, ...query.acceptable, ...query.harmful]) {
    // A buried clue's fact may never have been filed; every other label must name a stored memory.
    if (!known.has(id) && query.group !== 'clue') throw new Error(`Query ${query.id} names an unknown memory ${id}.`)
  }
  return { core, filler: buildFiller(fillerCount, new Set(core.map(memory => memory.text))), queries }
}

/** The store at one size: every labelled memory and as much filler as fits. */
export const storeAt = (corpus: BenchCorpus, size: number): BenchMemory[] =>
  [...corpus.core, ...corpus.filler.slice(0, Math.max(0, size - corpus.core.length))]
