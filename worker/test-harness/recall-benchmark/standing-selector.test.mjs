import assert from 'node:assert/strict'
import test from 'node:test'

import { chooseThreshold, selectStandingFacts } from './standing-selector.ts'

test('standing selector respects floor, capacity, descending relevance and stable recency ties', () => {
  const facts = [
    { id: 'old', ageDays: 12, value: .65 },
    { id: 'new', ageDays: 1, value: .65 },
    { id: 'best', ageDays: 8, value: .88 },
    { id: 'fourth', ageDays: 16, value: .63 },
    { id: 'unknown', ageDays: 0, value: NaN },
  ]
  const score = fact => fact.value
  assert.deepEqual(selectStandingFacts(facts, score, .65).map(fact => fact.id), ['best', 'new', 'old'])
  assert.deepEqual(selectStandingFacts(facts, score, .60).map(fact => fact.id), ['best', 'new', 'old'])
  assert.deepEqual(selectStandingFacts(facts, score, .90), [])
})

test('threshold selection prefers preserving evidence and rejecting harms over noise savings', () => {
  const options = [
    { floor: .45, lost: 1, addedHarm: 0, noiseRemoved: 900 },
    { floor: .50, lost: 0, addedHarm: 1, noiseRemoved: 600 },
    { floor: .55, lost: 0, addedHarm: 0, noiseRemoved: 50 },
    { floor: .60, lost: 0, addedHarm: 0, noiseRemoved: 50 },
  ]
  assert.equal(chooseThreshold(options).floor, .55)
})
