import assert from 'node:assert/strict'
import test from 'node:test'

import {
  readRunInvocationEvidence,
  runInvocationEvidenceKey,
  type RunInvocationEvidence,
} from '../src/run-invocations.js'

// The evidence an invocation receipt stores in two columns reads back as the
// typed union it was written from (docs/plans/2026-10-12-run-liveness-and-ownership.md, D5).

test('every evidence kind round-trips through its stored key', () => {
  const evidence: RunInvocationEvidence[] = [
    { kind: 'provider_invocation', providerInvocationId: 'ledger-inv-1' },
    { kind: 'local_attempt', attemptId: 'attempt-7' },
    { kind: 'tool_effect', toolEffectId: '7b0e5f40-58b4-4f39-9f43-1f2f8c2b6d9e' },
  ]
  for (const entry of evidence) {
    const stored = { evidence_kind: entry.kind, evidence_key: runInvocationEvidenceKey(entry) }
    assert.deepEqual(readRunInvocationEvidence(stored), entry)
  }
  assert.equal(readRunInvocationEvidence({ evidence_kind: null, evidence_key: null }), null)
})
