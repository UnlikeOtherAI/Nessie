import assert from 'node:assert/strict'
import test from 'node:test'
import {
  matchesSessionSecretFingerprint, sessionSecretFingerprint,
} from '../src/services/secret-session-fingerprint.js'
import { assertT3AnswerEvidence, T3_ANSWER_OPERATIONS } from '../src/services/t3-session/answers/operations.js'

test('save identity survives JSONB ordering and key rotation but rejects changed values and destinations', () => {
  const first = { activeVersion: 'first', keys: { first: 'synthetic-original-root' } }
  const rotated = { activeVersion: 'second', keys: { ...first.keys, second: 'synthetic-new-root' } }
  const target = { requestId: '__proto__', destinationRef: 'opaque:one', answerIndex: 0 }
  for (const value of ['04', ' ', '  čau\r\n 🧭 ', '\u0000']) {
    const fingerprint = sessionSecretFingerprint(first, target, value)
    assert.ok(matchesSessionSecretFingerprint(rotated,
      { answerIndex: 0, destinationRef: 'opaque:one', requestId: '__proto__' }, value, fingerprint))
    assert.equal(matchesSessionSecretFingerprint(rotated, target, `${value}x`, fingerprint), false)
    assert.equal(matchesSessionSecretFingerprint(rotated,
      { ...target, destinationRef: 'opaque:two' }, value, fingerprint), false)
    assert.equal(matchesSessionSecretFingerprint(rotated, { ...target, answerIndex: 1 }, value, fingerprint), false)
  }
})

test('save, resolution and provider evidence remain distinct and finite operations require original IDs', () => {
  assert.ok(T3_ANSWER_OPERATIONS.every(operation => operation.mode === 'finite'
    && operation.retry === 'same-command-id-and-exact-body'))
  assert.doesNotThrow(() => assertT3AnswerEvidence({ commandId: 'opaque:c', save: 'saved',
    resolution: 'unobserved', delivery: 'unoffered' }))
  assert.doesNotThrow(() => assertT3AnswerEvidence({ commandId: 'opaque:c', save: 'saved',
    resolution: 'resolved', delivery: 'unknown' }))
  assert.throws(() => assertT3AnswerEvidence({ commandId: 'opaque:c', save: 'pending',
    resolution: 'resolved', delivery: 'provider_observed' }))
  assert.throws(() => assertT3AnswerEvidence({ commandId: 'opaque:c', save: 'saved',
    resolution: 'unobserved', delivery: 'provider_observed' }))
})
