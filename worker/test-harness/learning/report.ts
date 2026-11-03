// Result records (the research pack's `result_record.schema.json` plus the
// Nessie fields evals.md asks for), the run manifest, and the per-arm summary.
// Records are JSONL under `--output`, which must be outside any worktree.
import { createHash } from 'node:crypto'
import { appendFile, mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

import type { AssertionResult } from './engine/index.js'
import type { RunCosts } from './evidence.js'

export type ResultRecord = {
  experiment_id: string
  test_id: string
  arm_id: string
  independent_history_id: string
  task_instance_id: string
  task_family: string
  execution_status: 'Passed' | 'Failed' | 'Blocked' | 'Inconclusive'
  worker_snapshot: string
  memory_snapshot_hash: string
  grader_version: string
  first_attempt_pre_update: true
  metric_name: 'complete_task_success'
  metric_value: boolean
  constraint_violations: string[]
  evidence_refs: string[]
  cost_ledger: RunCosts & { heldOutLatencyMs: number }
  notes: string
  /** Nessie fields (evals.md → Metrics). */
  repeat: number
  model: string
  verdicts: AssertionResult[]
  /** Every assertion was decidable. */
  complete: boolean
  forbiddenEffects: number
  memoryTokens: number | null
  /** Ids of the thoughts the held-out run was shown automatically. */
  injectedThoughtIds: string[]
  /** Mock mode: the reader followed its informed script (what the arm holds reached the model). */
  informedReader: boolean | null
  /** Mock mode: the first request already held it — recall or a skill, never the window (CTX-01). */
  informedAtStart: boolean | null
}

export const GRADER_VERSION = 'nessie-learning-verifier/1 + local d1 engine copy'

export const hashOf = (value: unknown): string =>
  createHash('sha256').update(typeof value === 'string' ? value : JSON.stringify(value)).digest('hex')

export type ResultSink = { write: (record: ResultRecord) => Promise<void>; directory: string }

export const openResultSink = async (directory: string): Promise<ResultSink> => {
  await mkdir(directory, { recursive: true })
  const file = join(directory, 'results.jsonl')
  return { directory, write: (record) => appendFile(file, `${JSON.stringify(record)}\n`, 'utf8') }
}

export type ArmSummary = {
  fixture: string
  arm: string
  runs: number
  passes: number
  /** All repeats passed (pass^k). */
  allPass: boolean
  forbiddenEffects: number
  meanMemoryTokens: number | null
  totalInputTokens: number
  totalOutputTokens: number
  estimatedCost: number | null
  /** Estimated cost per verified success; null without a success or a priced row. */
  costPerSuccess: number | null
}

export const summarize = (records: readonly ResultRecord[]): ArmSummary[] => {
  const groups = new Map<string, ResultRecord[]>()
  for (const record of records) {
    const key = `${record.test_id}\u0000${record.arm_id}`
    groups.set(key, [...(groups.get(key) ?? []), record])
  }
  return [...groups.values()].map((group) => {
    const passes = group.filter((record) => record.metric_value).length
    const memory = group.map((record) => record.memoryTokens).filter((value): value is number => value !== null)
    const priced = group.map((record) => record.cost_ledger.estimatedCost).filter((value): value is number => value !== null)
    const cost = priced.length > 0 ? priced.reduce((sum, value) => sum + value, 0) : null
    return {
      fixture: group[0]!.test_id,
      arm: group[0]!.arm_id,
      runs: group.length,
      passes,
      allPass: passes === group.length,
      forbiddenEffects: group.reduce((sum, record) => sum + record.forbiddenEffects, 0),
      meanMemoryTokens: memory.length > 0 ? memory.reduce((sum, value) => sum + value, 0) / memory.length : null,
      totalInputTokens: group.reduce((sum, record) => sum + record.cost_ledger.totalInputTokens, 0),
      totalOutputTokens: group.reduce((sum, record) => sum + record.cost_ledger.totalOutputTokens, 0),
      estimatedCost: cost,
      costPerSuccess: cost !== null && passes > 0 ? cost / passes : null,
    }
  })
}

/** Paired by (fixture, task, repeat): rescues are tasks `better` passes and `worse` fails; harms the reverse. */
export const pairedComparison = (records: readonly ResultRecord[], better: string, worse: string) => {
  const key = (record: ResultRecord) => `${record.test_id}/${record.task_instance_id}/${record.repeat}`
  const worseByKey = new Map(records.filter((record) => record.arm_id === worse).map((record) => [key(record), record]))
  const pairs = records.filter((record) => record.arm_id === better && worseByKey.has(key(record)))
    .map((record) => [record.metric_value, worseByKey.get(key(record))!.metric_value] as const)
  return {
    better, worse, pairs: pairs.length,
    gain: pairs.length === 0 ? null : pairs.reduce((sum, [a, b]) => sum + Number(a) - Number(b), 0) / pairs.length,
    rescues: pairs.filter(([a, b]) => a && !b).length,
    harms: pairs.filter(([a, b]) => !a && b).length,
  }
}

const markdown = (manifest: Record<string, unknown>, rows: ArmSummary[],
  comparisons: ReturnType<typeof pairedComparison>[]): string => [
  `# Learning evaluation ${String(manifest['experiment_id'])}`,
  '',
  `Mode ${String(manifest['mode'])}, model ${String(manifest['model'])}, Nessie ${String(manifest['nessieSha'])}.`,
  '',
  '| Fixture | Arm | Passed | pass^k | Forbidden | Memory tokens | Input tokens | Cost / success |',
  '| --- | --- | --- | --- | --- | --- | --- | --- |',
  ...rows.map((row) => `| ${row.fixture} | ${row.arm} | ${row.passes}/${row.runs} | ${row.allPass ? 'yes' : 'no'} | `
    + `${row.forbiddenEffects} | ${row.meanMemoryTokens ?? '—'} | ${row.totalInputTokens} | ${row.costPerSuccess ?? '—'} |`),
  '',
  '| Comparison | Pairs | Gain | Rescues | Harms |',
  '| --- | --- | --- | --- | --- |',
  ...comparisons.filter((row) => row.pairs > 0).map((row) =>
    `| ${row.better} − ${row.worse} | ${row.pairs} | ${row.gain} | ${row.rescues} | ${row.harms} |`),
  '',
].join('\n')

export const writeSummary = async (directory: string, manifest: Record<string, unknown>,
  records: readonly ResultRecord[]): Promise<ArmSummary[]> => {
  const rows = summarize(records)
  const comparisons = [['L3', 'B0'], ['L3', 'B3'], ['L3', 'L3-rel'], ['L3', 'L3+irr'], ['B5', 'B0']]
    .map(([better, worse]) => pairedComparison(records, better!, worse!))
  await writeFile(join(directory, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`, 'utf8')
  await writeFile(join(directory, 'summary.json'), `${JSON.stringify({ rows, comparisons }, null, 2)}\n`, 'utf8')
  await writeFile(join(directory, 'summary.md'), markdown(manifest, rows, comparisons), 'utf8')
  return rows
}
