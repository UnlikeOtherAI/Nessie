import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openResultSink, pairedComparison, summarize, type HarnessRecord } from '../test-harness/learning/report.js'

// Minimal summary inputs: this test concerns accounting, not schema admission.
const entry = (scope: string, status: string, tokens: number, cost: number | null): HarnessRecord => ({
  record: { fixture: 'NF-01', arm: 'L3', independentHistoryId: 'one-common-history',
    executionStatus: status, costs: { totalTokens: tokens } },
  nessie: { costScopeId: scope, memoryChannelTokens: 20, forbiddenEffects: 0, estimatedCost: cost },
} as HarnessRecord)

test('a missing or blocked feedback control cannot produce a rescue', () => {
  const corrective = entry('org-c', 'Passed', 20, null)
  corrective.record.arm = 'L3-corrective'
  const neutral = entry('org-n', 'Inconclusive', 15, null)
  neutral.record.arm = 'L3-neutral'
  const pair = (rows: HarnessRecord[]) => pairedComparison(rows, 'L3-corrective', 'L3-neutral')
  for (const rows of [[corrective, neutral], [corrective], [neutral]]) {
    assert.equal(pair(rows).unscored, 1)
    assert.equal(pair(rows).rescues, 0)
    assert.equal(pair(rows).gain, null)
  }
  neutral.record.executionStatus = 'Failed'
  assert.equal(pair([corrective, neutral]).rescues, 1)
  assert.throws(() => pair([corrective, corrective, neutral]), /Duplicate prospective feedback result/)
})

test('repeated rollouts of one common history retain every organisation cost and all terminal outcomes', () => {
  const [row] = summarize([entry('org-a', 'Passed', 10, 1), entry('org-a', 'Passed', 20, 2),
    entry('org-b', 'Blocked', 30, 3), entry('org-c', 'Failed', 40, 4)])
  assert.ok(row)
  assert.equal(row.runs, 4)
  assert.equal(row.passed, 2)
  assert.equal(row.blocked, 1)
  assert.equal(row.failed, 1)
  assert.equal(row.allPass, false)
  assert.equal(row.totalTokens, 90)
  assert.equal(row.estimatedCost, 9)
})

test('partial pricing remains unknown instead of under-reporting a lifecycle cost', () => {
  const [row] = summarize([entry('org-a', 'Passed', 20, 2), entry('org-b', 'Passed', 30, null)])
  assert.equal(row?.estimatedCost, null)
  assert.equal(row?.costPerSuccess, null)
})

test('a second study cannot overwrite or append to a retained result file', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'learning-report-'))
  try {
    await openResultSink(directory)
    const file = join(directory, 'results.jsonl')
    await writeFile(file, '{"retained":true}\n')
    await assert.rejects(openResultSink(directory), { code: 'EEXIST' })
    assert.equal(await readFile(file, 'utf8'), '{"retained":true}\n')
  } finally { await rm(directory, { recursive: true }) }
})

test('paired comparisons cannot match different generated worlds just because fixture and rollout match', () => {
  const learned = entry('learned', 'Passed', 10, null)
  const baseline = entry('baseline', 'Failed', 10, null)
  Object.assign(learned.record, { model: 'reader', task: 'task', repeat: 1, independentHistoryId: 'history-a' })
  Object.assign(baseline.record, { model: 'reader', task: 'task', repeat: 1, independentHistoryId: 'history-b', arm: 'B0' })
  assert.equal(pairedComparison([learned, baseline], 'L3', 'B0').pairs, 0)
  baseline.record.independentHistoryId = 'history-a'
  const paired = pairedComparison([learned, baseline], 'L3', 'B0')
  assert.equal(paired.pairs, 1)
  assert.equal(paired.rescues, 1)
})
