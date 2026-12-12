import assert from 'node:assert/strict'
import test from 'node:test'

import { partitionFor, relativeThoughtFloor, scoreAblation } from './packing-ablation.ts'

test('the relative floor uses five finite cosines and preserves the existing floor without a strong anchor', () => {
  assert.equal(relativeThoughtFloor(.6), .6)
  assert.equal(relativeThoughtFloor(.6, { cosine: [null, NaN, .64, .5, .7, .99] }), .6)
  assert.ok(Math.abs(relativeThoughtFloor(.6, { cosine: [.61, .8] }) - .7) < 1e-12)
})

test('related entities, facts and paraphrases never cross partitions', () => {
  for (const [group, ids] of [
    ['matrix', ['matrix/accounts/a#1', 'matrix/accounts/b#2']],
    ['clue', ['clue/hour#1', 'clue/hour#2']],
    ['change', ['change/pay#1', 'change/pay#2']],
    ['single', ['single/quiet-hours#0', 'single/quiet-hours#1']],
  ]) {
    const partitions = ids.map(id => partitionFor({ id, group }))
    assert.equal(partitions[0], partitions[1])
  }
  assert.equal(partitionFor({ id: 'no-answer/off#1', group: 'no-answer' }), 'held-out')
})

test('evidence and harmful deltas stay absolute when a noisy entry is replaced', () => {
  const query = { id: 'change/pay#1', group: 'change', style: 'history',
    relevant: ['available', 'retired', 'available'], acceptable: ['background'], harmful: ['wrong'] }
  const row = kept => [{ queryId: query.id, budget: 480, kept, tokens: 55 }]
  const [result] = Object.values(scoreAblation([query], new Set(['available', 'background', 'wrong']), 480,
    row(['available', 'available', 'retired', 'background']), row(['wrong'])))
  assert.deepEqual(result.lost, [[query.id, 'available']])
  assert.deepEqual(result.addedHarm, [[query.id, 'wrong']])
  assert.equal(result.baseline.evidence, 1)
  assert.equal(result.baseline.noise, 0)
  assert.equal(result.comparison.noise, 1)
  assert.throws(() => scoreAblation([query], new Set(), 480, [], row(['wrong'])), /No matched packed observation/)
})
