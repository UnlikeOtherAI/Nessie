import assert from 'node:assert/strict'
import { Buffer } from 'node:buffer'
import { readFileSync } from 'node:fs'
import test from 'node:test'

import { replayRepeatedEvidence } from './repeat-evidence-replay.mjs'

const frozen = JSON.parse(readFileSync(new URL('./repeat-evidence-freeze.json', import.meta.url), 'utf8'))

test('the frozen comparison keeps required and optional evidence and preserves exact body access', () => {
  const result = replayRepeatedEvidence(frozen, text => Buffer.byteLength(text))
  assert.deepEqual(result.counters, frozen.gates)
  assert.equal(result.cases.length, 21)
  for (const [index, question] of frozen.questions.entries()) {
    assert.deepEqual(result.cases[index].kinds, question.expected, question.id)
    assert.deepEqual(result.cases[index].prior, question.initial, question.id + ' initial state')
  }
  assert.equal(result.delivery.references, 2)
  assert.equal(result.history.references, 1)
  assert.equal(result.history.rehydrated, 2)
  assert.ok(result.history.rehydrationTokens > 0)
})

test('substitution never increases the full rendered payload size', () => {
  const result = replayRepeatedEvidence(frozen, text => text.includes('In this prompt') ? 8_000 : 1)
  assert.equal(result.delivery.references, 0)
  assert.equal(result.delivery.savedTokens, 0)
  assert.equal(result.counters.addedSearchTokens, 0)
})

test('invalid tokenizer counts fail the experiment rather than implying a saving', () => {
  assert.throws(() => replayRepeatedEvidence(frozen, () => Number.NaN), /Invalid payload token count/)
})
