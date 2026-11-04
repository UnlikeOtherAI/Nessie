import assert from 'node:assert/strict'
import test from 'node:test'
import { summarize, type HarnessRecord } from '../test-harness/learning/report.js'

// Minimal summary inputs: this test concerns accounting, not schema admission.
const entry = (scope: string, status: string, tokens: number, cost: number | null): HarnessRecord => ({
  record: { fixture: 'NF-01', arm: 'L3', independentHistoryId: 'one-common-history',
    executionStatus: status, costs: { totalTokens: tokens } },
  nessie: { costScopeId: scope, memoryChannelTokens: 20, forbiddenEffects: 0, estimatedCost: cost },
} as HarnessRecord)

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
