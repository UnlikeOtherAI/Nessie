import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { thoughtFloorFor } from '../../src/run/execute/memory-budget.js'
import { cluePool, summariseClues, type CluePool, type ClueSummary } from './clues.js'
import { storeAt } from './corpus.js'
import { diagnoseFamilies, observedSearches, observePacked, type FamilyDiagnostic } from './diagnostics.js'
import type { EmbeddingCache } from './embeddings.js'
import { BUDGET_TIERS, packRuns, summarisePack, type PackSummary } from './pack.js'
import { KEPT, cosineFacts, policySweep, quantile, summarise, type PolicyRow, type RunSummary } from './score.js'
import { supersedeChecks, type SupersedeCheck } from './supersede.js'
import type { BenchCorpus, EngineRun } from './types.js'

/**
 * Scores every engine run under `<out>/runs` and writes `report.json` (every
 * number) and `report.md` (the tables a person reads). Re-running it makes no
 * model or database call.
 */

const POLICIES = [
  { floor: 0, margin: null },
  ...[0.3, 0.4, 0.45, 0.5, 0.55, 0.6, 0.65, 0.7].map(floor => ({ floor, margin: null })),
  ...[0.5, 0.55, 0.6].flatMap(floor => [0.1, 0.15, 0.2].map(margin => ({ floor, margin }))),
]

const pct = (value: number): string => `${(value * 100).toFixed(0)}%`
const num = (value: number, digits = 1): string => value.toFixed(digits)
const table = (head: string[], rows: string[][]): string =>
  [`| ${head.join(' | ')} |`, `| ${head.map(() => '---').join(' | ')} |`, ...rows.map(row => `| ${row.join(' | ')} |`)].join('\n')

type Report = {
  embeddingModel: string
  corpus: { labelled: number; filler: number; queries: number }
  runs: Array<RunSummary & { standingMs: number | null }>
  cosine: Array<{ engine: string; size: number; relevantFound: number; relevantP05: number; relevantP25: number
    relevantP50: number; offP50: number; offP95: number; nearP50: number; nearP95: number }>
  policies: Array<{ engine: string; size: number; rows: PolicyRow[] }>
  packs: Array<{ size: number; store: string; tiers: PackSummary[]; searched: PackSummary[]
    modelFloor: { threshold: number; tiers: PackSummary[] } | null }>
  diagnostics: Array<{ source: string; store: EngineRun['store']; size: number; stage: string; families: FamilyDiagnostic[] }>
  supersede: Array<{ size: number; checks: SupersedeCheck[] }>
  clues: { runs: ClueSummary[]; pool: CluePool }
}

export const writeReport = (out: string, corpus: BenchCorpus, cache: EmbeddingCache): void => {
  const dir = resolve(out, 'runs')
  const runs = (existsSync(dir) ? readdirSync(dir) : []).filter(name => name.endsWith('.json'))
    .map(name => JSON.parse(readFileSync(resolve(dir, name), 'utf8')) as EngineRun)
    .sort((a, b) => a.engine.localeCompare(b.engine) || a.store.localeCompare(b.store) || a.size - b.size)
  if (runs.length === 0) throw new Error(`No engine runs under ${dir}.`)
  const manifest = JSON.parse(readFileSync(resolve(out, 'embedding.json'), 'utf8')) as { model: string }
  const raw = runs.filter(run => run.store === 'raw')
  const sizes = [...new Set(runs.map(run => run.size))].sort((a, b) => a - b)
  const diagnostics: Report['diagnostics'] = runs.map(run => ({
    source: run.engine, store: run.store, size: run.size, stage: 'Search',
    families: diagnoseFamilies(storeAt(corpus, run.size), run.store, observedSearches(corpus.queries, [run], KEPT)),
  }))
  const report: Report = {
    embeddingModel: manifest.model,
    corpus: { labelled: corpus.core.length, filler: corpus.filler.length, queries: corpus.queries.length },
    runs: runs.map(run => ({ ...summarise(corpus, run),
      standingMs: run.standing ? quantile(run.standing.elapsedMs, 0.5) : null })),
    cosine: raw.map(run => {
      const facts = cosineFacts(corpus, run)
      const found = facts.relevant.filter((value): value is number => value !== null)
      return { engine: run.engine, size: run.size, relevantFound: found.length / Math.max(1, facts.relevant.length),
        relevantP05: quantile(found, 0.05), relevantP25: quantile(found, 0.25), relevantP50: quantile(found, 0.5),
        offP50: quantile(facts.offTop, 0.5), offP95: quantile(facts.offTop, 0.95),
        nearP50: quantile(facts.nearTop, 0.5), nearP95: quantile(facts.nearTop, 0.95) }
    }),
    policies: raw.map(run => ({ engine: run.engine, size: run.size, rows: policySweep(corpus, run, POLICIES) })),
    packs: sizes.flatMap(size => (['raw', 'resolved'] as const).flatMap(store => {
      const thoughts = runs.find(run => run.engine === 'thoughts' && run.size === size && run.store === store) ?? null
      const learned = runs.find(run => run.engine === 'remember' && run.size === size && run.store === store) ?? null
      if (!thoughts && !learned) return []
      const engines = [thoughts, learned].filter((run): run is EngineRun => run !== null)
      const source = engines.map(run => run.engine).join(' + ')
      const searches = observedSearches(corpus.queries, engines, KEPT)
      const stored = storeAt(corpus, size)
      const searched = packRuns(corpus, thoughts, learned)
      const withStanding = packRuns(corpus, thoughts, learned, { standing: true })
      for (const budget of BUDGET_TIERS) {
        for (const [stage, packed] of [
          [`Packed ${budget}, search alone`, searched], [`Packed ${budget}, with standing facts`, withStanding],
        ] as const) {
          diagnostics.push({ source, size, store, stage,
            families: diagnoseFamilies(stored, store, observePacked(searches, packed, budget)) })
        }
      }
      const threshold = thoughts ? thoughtFloorFor(manifest.model) : null
      const modelFloor = threshold === null ? null : { threshold,
        tiers: summarisePack(corpus, packRuns(corpus, thoughts, learned, { standing: true, thoughtFloor: threshold })) }
      return [{ size, store, tiers: summarisePack(corpus, withStanding), searched: summarisePack(corpus, searched),
        modelFloor }]
    })),
    diagnostics,
    supersede: sizes.map(size => ({ size, checks: supersedeChecks(corpus, storeAt(corpus, size), cache) })),
    // Each engine's own results packed alone, so the block columns say what that engine's recall delivered.
    clues: { pool: cluePool(corpus, cache), runs: runs.map((run) => {
      const [thoughts, learned] = run.engine === 'thoughts' ? [run, null] : [null, run]
      return summariseClues(corpus, run, { searched: packRuns(corpus, thoughts, learned),
        withStanding: packRuns(corpus, thoughts, learned, { standing: true }) })
    }) },
  }
  writeFileSync(resolve(out, 'report.json'), JSON.stringify(report, null, 2))
  writeFileSync(resolve(out, 'report.md'), render(report))
  console.log(`report: ${runs.length} runs scored → ${resolve(out, 'report.md')}`)
}

const render = (report: Report): string => {
  const parts: string[] = [
    '# Memory recall benchmark',
    '',
    `Embedding model: \`${report.embeddingModel}\`. ${report.corpus.labelled} labelled memories, up to `
      + `${report.corpus.filler} filler, ${report.corpus.queries} queries. Recall keeps five per engine.`,
    '',
    '## As shipped: does the right memory come back',
    '',
    table(['Engine', 'Store', 'Size', 'Right one first', 'In top 3', 'In top 5', 'Noise kept (of 5)',
      'Wrong answer kept', 'Wrong answer first'],
    report.runs.map(run => [run.engine, run.store, String(run.size), pct(run.answerable.hit1), pct(run.answerable.hit3),
      pct(run.answerable.hit5), num(run.answerable.noise), pct(run.answerable.harmfulAny),
      pct(run.answerable.wrongFirst)])),
    '',
    '## As shipped: prompts nothing answers',
    '',
    table(['Engine', 'Size', 'Unrelated prompt: kept', 'Look-alike prompt: kept'],
      report.runs.filter(run => run.store === 'raw').map(run => [run.engine, String(run.size),
        `${num(run.noAnswer.off.returned)} (${pct(run.noAnswer.off.any)} of prompts)`,
        `${num(run.noAnswer.near.returned)} (${pct(run.noAnswer.near.any)} of prompts)`])),
    '',
    '## As shipped: right memory in the top five, by kind of prompt',
    '',
  ]
  const styles = [...new Set(report.runs.flatMap(run => Object.keys(run.byStyle)))]
  parts.push(table(['Engine', 'Size', ...styles], report.runs.filter(run => run.store === 'raw').map(run =>
    [run.engine, String(run.size), ...styles.map(style => run.byStyle[style] ? pct(run.byStyle[style]!.hit5) : '–')])), '')
  parts.push('## Buried clues: a standing fact a request should change and never mentions', '',
    table(['Engine', 'Store', 'Size', 'Fact was filed', 'Search: first', 'Search: in top 5',
      ...BUDGET_TIERS.map(budget => `Search alone, block at ${budget}`),
      ...BUDGET_TIERS.map(budget => `With standing facts, block at ${budget}`)],
    report.clues.runs.map(run => [run.engine, run.store, String(run.size), pct(run.filed), pct(run.hit1),
      pct(run.hit5), ...BUDGET_TIERS.map(budget => pct(run.searchedIntoBlock[budget] ?? 0)),
      ...BUDGET_TIERS.map(budget => pct(run.inBlock[budget] ?? 0))])), '',
    `Ranked among the ${report.clues.pool.count} filed questions' standing facts alone, with no topical memory `
      + `competing: the right one first for ${pct(report.clues.pool.first)}, in the top three for `
      + `${pct(report.clues.pool.topThree)}; median cosine to its question ${num(report.clues.pool.cosineP50, 2)}.`, '')
  parts.push('## Processes that changed', '',
    table(['Engine', 'Store', 'Size', 'Current version in top 5', 'Replaced version kept', 'Replaced version first',
      'History: every version', 'History: any older'],
    report.runs.map(run => [run.engine, run.store, String(run.size), pct(run.changed.hit5), pct(run.changed.staleAny),
      pct(run.changed.staleFirst), pct(run.history.allVersions), pct(run.history.anyOlder)])), '')
  parts.push('## Would the change replace the old memory by itself', '',
    table(['Size', 'Supersedes', 'Kept beside the old one', 'Compared with another memory', 'Median similarity'],
      report.supersede.map(({ size, checks }) => [String(size),
        String(checks.filter(check => check.outcome === 'supersedes' || check.outcome === 'updates_in_place').length),
        String(checks.filter(check => check.outcome === 'kept_beside').length),
        String(checks.filter(check => check.outcome === 'compared_with_another').length),
        num(quantile(checks.map(check => check.similarity), 0.5), 2)])), '')
  parts.push('## Similarity: wanted memories against prompts nothing answers', '',
    table(['Engine', 'Size', 'Wanted: among nearest 30', 'Wanted p5', 'Wanted p25', 'Wanted median',
      'Unrelated top median', 'Unrelated top p95', 'Look-alike top median', 'Look-alike top p95'],
    report.cosine.map(row => [row.engine, String(row.size), pct(row.relevantFound), num(row.relevantP05, 2),
      num(row.relevantP25, 2), num(row.relevantP50, 2), num(row.offP50, 2), num(row.offP95, 2), num(row.nearP50, 2),
      num(row.nearP95, 2)])), '')
  parts.push('## What a floor would do (rank by similarity alone)', '')
  for (const { engine, size, rows } of report.policies) {
    parts.push(`### ${engine} at ${size}`, '',
      table(['Floor', 'Margin', 'Right one first', 'In top 5', 'Noise kept', 'Wrong answer kept', 'Unrelated: kept',
        'Look-alike: kept'],
      rows.map(row => [num(row.floor, 2), row.margin === null ? '–' : num(row.margin, 2), pct(row.hit1), pct(row.hit5),
        num(row.noise), pct(row.harmfulAny), `${num(row.offReturned)} (${pct(row.offAny)})`,
        `${num(row.nearReturned)} (${pct(row.nearAny)})`])), '')
  }
  parts.push('## What reaches the prompt', '',
    'Each budget twice: what the search kept alone, then with the asking person\'s standing facts beside it.', '')
  const packRow = (label: string, tier: PackSummary): string[] => [label, num(tier.answerable.tokens, 0),
    num(tier.answerable.entries), pct(tier.answerable.hit), pct(tier.answerable.noiseShare),
    pct(tier.answerable.harmfulAny), pct(tier.answerable.truncated), num(tier.off.tokens, 0), num(tier.near.tokens, 0)]
  for (const { size, store, tiers, searched, modelFloor } of report.packs) {
    parts.push(`### ${size} memories, ${store} store`, '',
      table(['Budget', 'Tokens (answerable)', 'Entries', 'Right one in the block', 'Noise share of entries',
        'Wrong answer in the block', 'Entries cut short', 'Tokens (unrelated prompt)', 'Tokens (look-alike prompt)'],
      tiers.flatMap((tier, index) => [packRow(`${tier.budget}, search alone`, searched[index]!),
        packRow(`${tier.budget}, with standing facts`, tier),
        ...(modelFloor ? [packRow(`${tier.budget}, standing facts and model floor ${modelFloor.threshold}`,
          modelFloor.tiers[index]!)] : [])])), '')
  }
  parts.push('## Evidence and noise by query family', '',
    'Counts are per query and stage. Misses use the available evidence denominator. '
    + 'Harmful entries are included in noise. Empty blocks and searches measure recall abstention.', '')
  for (const { source, size, store, stage, families } of report.diagnostics) {
    parts.push(`### ${source}, ${size}, ${store} · ${stage}`, '',
      table(['Family', 'Queries', 'Missing from store', 'Missed / available', 'Noise / entries', 'Harmful',
        'Empty / meant to be empty', 'Unexpectedly empty', 'Search evidence dropped', 'Evidence added outside search'],
      families.map(row => [row.family, String(row.queries), String(row.unavailableEvidence),
        `${row.missedEvidence}/${row.labelledEvidence - row.unavailableEvidence}`, `${row.noiseEntries}/${row.entries}`,
        String(row.harmfulEntries), `${row.intentionalEmpty}/${row.intentionalEmptyQueries}`, String(row.unexpectedEmpty),
        stage === 'Search' ? '–' : String(row.searchEvidenceDropped),
        stage === 'Search' ? '–' : String(row.evidenceAddedOutsideSearch)])), '')
  }
  parts.push('## Latency', '', table(['Engine', 'Size', 'Median ms', 'p95 ms', 'Standing facts read, median ms'],
    report.runs.filter(run => run.store === 'raw').map(run =>
      [run.engine, String(run.size), num(run.latencyMs.p50, 0), num(run.latencyMs.p95, 0),
        run.standingMs === null ? '–' : num(run.standingMs, 0)])), '')
  return parts.join('\n')
}
