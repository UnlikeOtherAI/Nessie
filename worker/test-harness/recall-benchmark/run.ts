import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

import pg from 'pg'

import { buildCorpus, storeAt } from './corpus.js'
import { EmbeddingCache, jinaSource, ollamaSource, type EmbeddingSource, type EmbeddingTag } from './embeddings.js'
import { ThoughtsEngine } from './thoughts-engine.js'
import { CLUE_TEXTS, type BenchCorpus, type BenchMemory, type ClueText, type EngineResult, type EngineRun } from './types.js'

/**
 * The memory recall benchmark: does the memory a run needs come back, and how
 * much else comes with it, as the store grows
 * (docs/testing/memory-recall-benchmark.md). Request-only, never CI.
 *
 *   export   write the labelled corpus for both engines (`--clue-text` picks the buried clues' wording)
 *   embed    embed every memory and question once, into a file beside it
 *   thoughts run Nessie's thought search at each store size
 *   report   score every engine run found and write the report
 */

const [command, ...rest] = process.argv.slice(2)
const option = (name: string): string | null => {
  const index = rest.indexOf(`--${name}`)
  return index < 0 ? null : rest[index + 1] ?? ''
}
const required = (name: string): string => {
  const value = option(name)
  if (!value) throw new Error(`Pass --${name}.`)
  return value
}
const out = resolve(required('out'))
const sizes = (option('sizes') ?? '300,1000,3000,10000').split(',').map(Number).sort((a, b) => a - b)
if (new Set(sizes).size !== sizes.length || sizes.some(size => !Number.isSafeInteger(size) || size < 1)) {
  throw new Error('--sizes requires distinct positive integers.')
}

type EmbeddingManifest = { model: string; asymmetric: boolean; file: string }
const manifestPath = resolve(out, 'embedding.json')
const loadCorpus = (): BenchCorpus => JSON.parse(readFileSync(resolve(out, 'corpus.json'), 'utf8')) as BenchCorpus
const loadCache = (source: EmbeddingSource | null = null): EmbeddingCache => {
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as EmbeddingManifest
  return new EmbeddingCache(resolve(out, manifest.file), manifest.asymmetric, source)
}

/** What the memory service embeds for a thought Nessie admitted: its descriptor and applicability. */
export const rememberPassage = (memory: BenchMemory): string =>
  `${memory.text.slice(0, 2000)}\n${memory.about ? `About ${memory.about}.` : 'When it is relevant.'}`

const exportCorpus = (): void => {
  mkdirSync(out, { recursive: true })
  const clueText = (option('clue-text') ?? 'own') as ClueText
  if (!CLUE_TEXTS.includes(clueText)) throw new Error(`--clue-text is one of ${CLUE_TEXTS.join(', ')}.`)
  const corpus = buildCorpus(Number(option('filler') ?? 20_000), clueText)
  writeFileSync(resolve(out, 'corpus.json'), JSON.stringify(corpus))
  const near = corpus.filler.filter(memory => memory.near).length
  console.log(`corpus: ${corpus.core.length} labelled memories, ${corpus.filler.length} filler (${near} look-alike), `
    + `${corpus.queries.length} queries`)
}

const embed = async (): Promise<void> => {
  const jinaKeyFile = option('jina-key-file')
  const ledger = rest.includes('--ledger-jina')
  const ledgerToken = process.env.BENCH_JINA_BEARER?.trim()
  if (ledger && (jinaKeyFile || option('ollama-url') || !ledgerToken)) {
    throw new Error('--ledger-jina requires a scoped BENCH_JINA_BEARER and a single embedding provider.')
  }
  const source = ledger ? jinaSource(ledgerToken!, 'ledger')
    : jinaKeyFile ? jinaSource(readFileSync(jinaKeyFile, 'utf8').trim())
    : ollamaSource(required('ollama-url'), required('ollama-model'))
  const manifest: EmbeddingManifest = { model: source.model, asymmetric: source.asymmetric,
    file: `embeddings-${source.model.replace(/[^a-z0-9.-]+/giu, '_')}.jsonl` }
  if (existsSync(manifestPath)) {
    const existing = JSON.parse(readFileSync(manifestPath, 'utf8')) as EmbeddingManifest
    if (existing.model !== manifest.model || existing.asymmetric !== manifest.asymmetric || existing.file !== manifest.file) {
      throw new Error('Existing embedding manifest differs from the requested source.')
    }
  } else writeFileSync(manifestPath, JSON.stringify(manifest))
  const cache = loadCache(source)
  const corpus = loadCorpus()
  const largest = sizes.at(-1)!
  const store = storeAt(corpus, largest)
  if (store.length !== largest) throw new Error(`The corpus contains ${store.length} memories for requested ${largest}.`)
  const queries = corpus.queries.map(query => query.text)
  const started = Date.now()
  const progress = (label: string) => (done: number, total: number): void => {
    if (done % 640 === 0 || done === total) {
      console.log(`  ${label}: ${done}/${total} after ${Math.round((Date.now() - started) / 1000)}s`)
    }
  }
  const engine = option('embedding-engine') ?? 'both'
  if (engine !== 'thoughts' && engine !== 'remember' && engine !== 'both') {
    throw new Error('--embedding-engine must be thoughts, remember, or both.')
  }
  const groups = new Map<EmbeddingTag, string[]>()
  const add = (tag: EmbeddingTag, texts: string[]): void => {
    groups.set(tag, [...groups.get(tag) ?? [], ...texts])
  }
  if (engine !== 'remember') {
    add(cache.tagFor('thoughts', 'query'), queries)
    add(cache.tagFor('thoughts', 'passage'), store.map(memory => memory.text))
  }
  if (engine !== 'thoughts') {
    add(cache.tagFor('remember', 'query'), queries)
    add(cache.tagFor('remember', 'passage'), store.map(rememberPassage))
  }
  const pending = [...groups].reduce((sum, [tag, texts]) => sum + cache.missing(tag, texts).length, 0)
  const maxNew = Number(option('max-new-vectors') ?? Number.MAX_SAFE_INTEGER)
  if (!Number.isSafeInteger(maxNew) || maxNew < 0 || pending > maxNew) {
    throw new Error(`${pending} missing vectors exceed --max-new-vectors ${maxNew}.`)
  }
  console.log(`${pending} new unique embedding keys across ${groups.size} cache tags`)
  for (const [tag, texts] of groups) await cache.ensure(tag, texts, 64, progress(tag))
  console.log(`embedded with ${source.model} in ${Math.round((Date.now() - started) / 1000)}s`)
}

const thoughts = async (): Promise<void> => {
  const databaseUrl = process.env['DATABASE_URL']
  if (!databaseUrl) throw new Error('Export DATABASE_URL for a dedicated, migrated benchmark database.')
  const corpus = loadCorpus()
  const cache = loadCache()
  if (sizes.some(size => storeAt(corpus, size).length !== size)) {
    throw new Error('The corpus cannot fill every requested size.')
  }
  const bounded = rest.includes('--bounded-scale')
  const pool = new pg.Pool({ connectionString: databaseUrl, max: bounded ? 1 : 4,
    ...(bounded ? { statement_timeout: 10_000, connectionTimeoutMillis: 5_000 } : {}) })
  const engine = new ThoughtsEngine(pool, cache)
  const olderVersions = corpus.core.filter(memory => memory.supersededBy !== null).map(memory => memory.id)
  mkdirSync(resolve(out, 'runs'), { recursive: true })
  await engine.open()
  try {
    let seeded = 0
    for (const size of sizes) {
      const store = storeAt(corpus, size)
      // `--same-age` is the control for the ranking's recency term: every memory filed on one day.
      await engine.seed(store.slice(seeded).map(memory => rest.includes('--same-age') ? { ...memory, ageDays: 30 } : memory))
      seeded = store.length
      // The keyed read must find exactly the facts the corpus marks: the report packs those.
      for (const state of ['raw', 'resolved'] as const) {
        if (state === 'resolved') await engine.setRetired(olderVersions, true)
        const liveSize = await engine.count()
        const expectedLive = state === 'raw' ? size : size - olderVersions.length
        if (liveSize !== expectedLive) {
          throw new Error(`Requested ${size} ${state}: found ${liveSize} live rows, expected ${expectedLive}.`)
        }
        const standing = await engine.standing()
        const expected = store.filter(memory => memory.standing && (state === 'raw' || memory.supersededBy === null))
          .map(memory => memory.id)
        if ([...standing.ids].sort().join() !== expected.sort().join()) {
          throw new Error(`The keyed read returned unexpected standing facts at ${size} ${state}.`)
        }
        const started = Date.now()
        const results: EngineResult[] = []
        for (const query of corpus.queries) results.push(await engine.search(query, { nearest: !bounded }))
        if (state === 'resolved') await engine.setRetired(olderVersions, false)
        const run: EngineRun = { engine: 'thoughts', store: state, size: seeded, liveSize, results,
          searchProbe: bounded ? 'without-exact-nearest' : 'with-exact-nearest',
          embeddingProfile: cache.asymmetric ? 'asymmetric' : 'symmetric',
          standing: { count: standing.ids.length, elapsedMs: standing.elapsedMs } }
        writeFileSync(resolve(out, 'runs', `thoughts-${state}-${size}.json`), JSON.stringify(run))
        console.log(`thoughts ${state} at ${seeded}: ${results.length} queries in `
          + `${Math.round((Date.now() - started) / 1000)}s`)
      }
    }
  } finally {
    await engine.close()
    await pool.end()
  }
}

if (command === 'export') exportCorpus()
else if (command === 'embed') await embed()
else if (command === 'thoughts') await thoughts()
// Loaded on demand: scoring pulls in the packer and the supersede rule, which a search run does not need.
else if (command === 'report') (await import('./report.js')).writeReport(out, loadCorpus(), loadCache())
else throw new Error('Commands: export, embed, thoughts, report.')
