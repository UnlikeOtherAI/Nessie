import assert from 'node:assert/strict'
import test from 'node:test'
import { ticketCompletionRule, withMergeHandoff } from './dev-ticket-writer.js'

test('merge handoff guidance fits beside the PR marker without truncating the brief or settlement rule', () => {
  const brief = 'Implement the agreed change. ' + ticketCompletionRule
  const full = withMergeHandoff(brief, 19_700)
  assert.ok(full.startsWith(brief))
  assert.match(full, /leave the PR open/)
  assert.equal(withMergeHandoff(brief, full.length), full)
  assert.equal(withMergeHandoff(brief, full.length - 1), brief)
})
