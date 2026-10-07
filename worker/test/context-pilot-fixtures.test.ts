import assert from 'node:assert/strict'
import test from 'node:test'
import { CONTEXT_PILOT_FIXTURES, evaluatePilotAnswer } from '../test-harness/context-pilot/fixtures.js'

test('the independent pilot oracle rejects plausible summaries and invented source identifiers', () => {
  const fixture = CONTEXT_PILOT_FIXTURES[0]!
  const pageIds = ['release-page', 'retry-page', 'integrity-page', 'archive-page']
  const answer = { ...fixture.answer, sourcePageIds: pageIds.slice(0, 3) }
  assert.deepEqual(evaluatePilotAnswer(fixture, JSON.stringify(answer), pageIds), { correct: true, sources: true })
  assert.equal(evaluatePilotAnswer(fixture, JSON.stringify({ ...answer, checksum: 'QA:TRAIN-A:3' }), pageIds).correct, false)
  assert.equal(evaluatePilotAnswer(fixture, JSON.stringify({ ...answer, retryLimit: 9 }), pageIds).correct, false)
  assert.equal(evaluatePilotAnswer(fixture, JSON.stringify({ ...answer, sourcePageIds: ['invented'] }), pageIds).sources, false)
  assert.equal(evaluatePilotAnswer(fixture, 'The release is good.', pageIds).correct, false)
})
