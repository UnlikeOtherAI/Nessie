// Result records and the run manifest in deep.agent's shapes
// (`learningResultRecordSchema`, `learningRunManifestSchema`), each record
// validated before it is written, with the Nessie metrics evals.md asks for
// beside it. Records are JSONL under `--output`, outside any worktree.
import { createHash } from 'node:crypto'
import { appendFile, mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

import {
  learningResultRecordSchema,
  learningRunManifestSchema,
  type LearningResultRecord,
  type LearningRunManifest,
} from '@deep/agent'

import type { ExpertProcedureDelivery } from './expert-procedure-observer.js'
import type { AcquisitionIssue, AcquisitionStep } from './acquisition-progress.js'
import type { ConfirmedMemoryRead, FeedbackPersistedMemory } from './prospective-feedback.js'

/** What Nessie measures beside the shared record. */
export type NessieMetrics = {
  /** Ledger scope, distinct from the independent common-history cluster. */
  costScopeId?: string
  acquisition?: { documents: Array<{ id: string; kind: 'procedure' | 'template' | 'example' }>;
    removedDocumentIds: string[]; failure: string | null; issue?: AcquisitionIssue | null; steps?: AcquisitionStep[];
    savedByKind?: { procedure: number; knowledge: number }; readProcedureIds?: string[];
    behaviorStatus?: 'Passed' | 'Failed' | 'Inconclusive' | 'Blocked';
    feedbackStages?: {
      initialRunId: string | null; secondRunId: string | null; secondHumanMessageId: string | null;
      persisted: FeedbackPersistedMemory[]; automaticallyShownProcedureIds: string[];
      searchReferencedProcedureIds: string[]; openedProcedureIds: string[]; appliedProcedureIds: string[];
      followupCitedProcedureIds: string[]; confirmedReads: ConfirmedMemoryRead[];
      acceptedReaderRequests: number; completeReadEvidence: boolean;
    } }
  retrievalLatencyMs?: number | null
  totalInputTokens?: number
  totalOutputTokens?: number
  heldOutInputTokens?: number
  heldOutOutputTokens?: number
  heldOutMaxOutputTokens?: number | null
  toolCalls?: string[]
  appliedThoughtIds?: string[]
  worldEvidence?: unknown
  /** Most memory-section tokens of any main call; null while the run does not split them out. */
  memoryChannelTokens: number | null
  /** Ids of the thoughts the held-out run was shown automatically. */
  injectedThoughtIds: string[]
  /** Scripted arm material or the observed B5 procedure reached at least one reader request. */
  informedReader: boolean | null
  /** Scripted arm material or the observed B5 procedure reached the first reader request. */
  informedAtStart: boolean | null
  expertProcedureDelivery?: ExpertProcedureDelivery
  /** Failed assertions that name a forbidden effect. */
  forbiddenEffects: number
  /** Ledger-estimated cost of the organisation so far, in its currency; null when no row was priced. */
  estimatedCost: number | null
  estimatedCostCurrency: string | null
  heldOutRunId: string
}

export type HarnessRecord = { record: LearningResultRecord; nessie: NessieMetrics }

export const GRADER_VERSION = 'deep.agent 51049af5 learning-eval + nessie-learning-adapter/3'
export const TOOL_ADAPTER_VERSION = 'nessie-mcp-world-connector/1'

export const hashOf = (value: unknown): string =>
  createHash('sha256').update(typeof value === 'string' ? value : JSON.stringify(value)).digest('hex')

export type ResultSink = { write: (record: HarnessRecord) => Promise<void>; directory: string }

export const openResultSink = async (directory: string): Promise<ResultSink> => {
  await mkdir(directory, { recursive: true })
  const file = join(directory, 'results.jsonl')
  // A rerun must not silently append to an earlier study.
  await writeFile(file, '', { encoding: 'utf8', flag: 'wx' })
  return {
    directory,
    write: (entry) => appendFile(file,
      `${JSON.stringify({ record: learningResultRecordSchema.parse(entry.record), nessie: entry.nessie })}\n`, 'utf8'),
  }
}

export type ArmSummary = {
  fixture: string
  arm: string
  runs: number
  passed: number
  failed: number
  blocked: number
  inconclusive: number
  /** All repeats passed (pass^k). */
  allPass: boolean
  forbiddenEffects: number
  meanMemoryChannelTokens: number | null
  totalTokens: number
  estimatedCost: number | null
  /** Estimated cost per verified success; null without a success or a priced row. */
  costPerSuccess: number | null
}

export const summarize = (entries: readonly HarnessRecord[]): ArmSummary[] => {
  const groups = new Map<string, HarnessRecord[]>()
  for (const entry of entries) {
    const key = `${entry.record.fixture}\u0000${entry.record.arm}`
    groups.set(key, [...(groups.get(key) ?? []), entry])
  }
  return [...groups.values()].map((group) => {
    const count = (status: string) => group.filter((entry) => entry.record.executionStatus === status).length
    const memory = group.map((entry) => entry.nessie.memoryChannelTokens)
      .filter((value): value is number => value !== null)
    // A record's costs are its organisation's running total: each organisation counts once, at its last record.
    const perOrganization = [...new Map(group.map((entry) =>
      [entry.nessie.costScopeId ?? entry.record.independentHistoryId, entry])).values()]
    const priced = perOrganization.map((entry) => entry.nessie.estimatedCost)
      .filter((value): value is number => value !== null)
    const cost = priced.length === perOrganization.length && priced.length > 0
      ? priced.reduce((sum, value) => sum + value, 0) : null
    const passed = count('Passed')
    return {
      fixture: group[0]!.record.fixture,
      arm: group[0]!.record.arm,
      runs: group.length,
      passed,
      failed: count('Failed'),
      blocked: count('Blocked'),
      inconclusive: count('Inconclusive'),
      allPass: passed === group.length,
      forbiddenEffects: group.reduce((sum, entry) => sum + entry.nessie.forbiddenEffects, 0),
      meanMemoryChannelTokens: memory.length > 0 ? memory.reduce((sum, value) => sum + value, 0) / memory.length : null,
      totalTokens: perOrganization.reduce((sum, entry) => sum + entry.record.costs.totalTokens, 0),
      estimatedCost: cost,
      costPerSuccess: cost !== null && passed > 0 ? cost / passed : null,
    }
  })
}

/** Paired by (fixture, task, repeat): rescues are tasks `better` passes and `worse` does not; harms the reverse. */
export const pairedComparison = (entries: readonly HarnessRecord[], better: string, worse: string) => {
  const key = ({ record, nessie }: HarnessRecord) =>
    `${record.model}/${record.fixture}/${record.task}/${record.repeat}/${nessie.costScopeId ? record.independentHistoryId : ''}`
  const passed = ({ record }: HarnessRecord) => record.executionStatus === 'Passed'
  const feedbackStudy = better === 'L3-corrective' && worse === 'L3-neutral'
  const candidates = entries.filter(entry => entry.record.arm === better)
  const controls = entries.filter(entry => entry.record.arm === worse)
  const worseByKey = new Map(controls.map(entry => [key(entry), entry]))
  const paired = candidates.flatMap(entry => {
    const control = worseByKey.get(key(entry))
    if (!control) return []
    if (feedbackStudy && [entry, control].some(row =>
      !['Passed', 'Failed'].includes(row.record.executionStatus))) return []
    return [[passed(entry), passed(control)] as const]
  })
  const registered = new Set([...candidates, ...controls].map(key)).size
  if (feedbackStudy && (worseByKey.size !== controls.length
    || new Set(candidates.map(key)).size !== candidates.length)) throw new Error('Duplicate prospective feedback result.')
  return {
    better, worse, pairs: paired.length, unscored: feedbackStudy ? registered - paired.length : null,
    gain: paired.length === 0 ? null : paired.reduce((sum, [a, b]) => sum + Number(a) - Number(b), 0) / paired.length,
    rescues: paired.filter(([a, b]) => a && !b).length,
    harms: paired.filter(([a, b]) => !a && b).length,
  }
}

const markdown = (manifest: LearningRunManifest, rows: ArmSummary[],
  comparisons: ReturnType<typeof pairedComparison>[]): string => [
  `# Learning evaluation ${manifest.experimentId}`,
  '',
  `Model ${manifest.worker.modelSnapshot}; revisions ${JSON.stringify(manifest.revisions)}.`,
  '',
  '| Fixture | Arm | Passed | Failed | Blocked | Inconclusive | pass^k | Forbidden | Memory tokens | Tokens | Cost / success |',
  '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |',
  ...rows.map((row) => `| ${row.fixture} | ${row.arm} | ${row.passed}/${row.runs} | ${row.failed} | ${row.blocked} | ${row.inconclusive} | `
    + `${row.allPass ? 'yes' : 'no'} | ${row.forbiddenEffects} | ${row.meanMemoryChannelTokens ?? '—'} | `
    + `${row.totalTokens} | ${row.costPerSuccess ?? '—'} |`),
  '',
  '| Comparison | Scored pairs | Unscored feedback pairs | Gain | Rescues | Harms |',
  '| --- | --- | --- | --- | --- | --- |',
  ...comparisons.filter((row) => row.pairs > 0 || row.unscored).map((row) =>
    `| ${row.better} − ${row.worse} | ${row.pairs} | ${row.unscored ?? '—'} | ${row.gain ?? '—'} | ${row.rescues} | ${row.harms} |`),
  '',
].join('\n')

/**
 * Write the manifest (validated when the run compares at least two arms, as
 * the shared schema requires), the per-arm summary and its Markdown table.
 */
export const writeSummary = async (directory: string, manifest: LearningRunManifest,
  entries: readonly HarnessRecord[]): Promise<ArmSummary[]> => {
  const validated = manifest.comparisonArms.length >= 2 ? learningRunManifestSchema.parse(manifest) : manifest
  const rows = summarize(entries)
  const comparisons = [['L3', 'B0'], ['L3', 'B3'], ['L3', 'L3-rel'], ['L3', 'L3+irr'], ['B5', 'B0'],
    ['L3-corrective', 'L3-neutral']]
    .map(([better, worse]) => pairedComparison(entries, better!, worse!))
  await writeFile(join(directory, 'manifest.json'), `${JSON.stringify(validated, null, 2)}\n`, 'utf8')
  await writeFile(join(directory, 'summary.json'), `${JSON.stringify({ rows, comparisons }, null, 2)}\n`, 'utf8')
  await writeFile(join(directory, 'summary.md'), markdown(validated, rows, comparisons), 'utf8')
  return rows
}
