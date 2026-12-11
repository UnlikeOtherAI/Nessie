/**
 * The recall benchmark's records (docs/testing/memory-recall-benchmark.md).
 * A memory is one stored statement; a query is one prompt a run would recall
 * for, with the memories that should and should not come back.
 */

export type BenchMemory = {
  /**
   * Stable across runs: `matrix/<topic>/<entity>`, `change/<chain>/v<n>`, `single/<family>/<key>`,
   * `clue/<id>/fact`, `clue/<id>/d<n>`, `filler/<n>`.
   */
  id: string
  group: 'matrix' | 'change' | 'single' | 'clue' | 'filler'
  family: string | null
  text: string
  /** What the memory is about, as the extraction would name it. */
  about: string | null
  ageDays: number
  /** In a change chain: the version that replaced this one. */
  supersededBy: string | null
  /** Filler written in the labelled sets' own vocabulary, about other things. */
  near: boolean
  /** A fact about the person asking that recall loads by key, whatever the question (`recallStandingFacts`). */
  standing?: boolean
}

export type QueryStyle =
  | 'direct' | 'task' | 'paraphrase' | 'keyword' | 'typo' | 'foreign'
  | 'current' | 'history' | 'off' | 'near'
  /** A request a standing fact should change, which never mentions it. */
  | 'buried'

export type BenchQuery = {
  id: string
  group: 'matrix' | 'change' | 'single' | 'clue' | 'no-answer'
  style: QueryStyle
  text: string
  /** Should come back. Empty for a prompt nothing answers. */
  relevant: string[]
  /** Related and harmless: neither rewarded nor counted as noise. */
  acceptable: string[]
  /** The wrong answer: another entity's, or a version that was replaced. */
  harmful: string[]
}

/** Which wording of the extraction instruction wrote the buried-clue memories (`corpus/clues.json`). */
export const CLUE_TEXTS = ['plain', 'plain-b', 'bearing', 'own', 'own-b'] as const
export type ClueText = (typeof CLUE_TEXTS)[number]

export type BenchCorpus = {
  /** The labelled memories, present at every size. */
  core: BenchMemory[]
  /** Filler in a fixed order; a smaller store is a prefix of a larger one. */
  filler: BenchMemory[]
  queries: BenchQuery[]
}

/** One engine's answer to one query at one store size. */
export type EngineResult = {
  queryId: string
  /** Memory ids in the order the engine returned them. */
  ranked: string[]
  /** Cosine similarity to the query for each returned memory, when the engine exposes it. */
  cosine: Array<number | null>
  /**
   * The store's nearest memories by cosine alone, deeper than the engine
   * returns, for measuring a floor the engine does not apply.
   */
  nearest: Array<{ id: string; cosine: number }>
  /** Whether the lexical arm matched each returned memory. */
  lexical?: boolean[]
  elapsedMs: number
}

export type EngineRun = {
  engine: 'thoughts' | 'remember' | 'remember-text'
  /** `raw`: every version of a changed memory is live. `resolved`: only the newest is. */
  store: 'raw' | 'resolved'
  /** Nominal prefix size before superseded versions are kept out of reads. */
  size: number
  /** Counted live within the seeded organization; unavailable in historical runs. */
  liveSize?: number
  /** Whether the harness also issued a separate exact nearest-neighbor probe after each search. */
  searchProbe?: 'with-exact-nearest' | 'without-exact-nearest'
  embeddingProfile: string
  results: EngineResult[]
  /** The keyed read of the asking person's standing facts at this size: how many it found, and how long it took. */
  standing?: { count: number; elapsedMs: number[] }
}
