import assert from 'node:assert/strict'
import test from 'node:test'
import { reconcileToolGroupUsageEvidence } from '../src/services/tool-group-usage-reconciliation.js'
import { evaluationFixture } from './tool-group-evaluation-fixture.js'

test('no configured authoritative reader leaves saved usage unchanged and fails closed', async () => {
  const f = evaluationFixture()
  await assert.rejects(reconcileToolGroupUsageEvidence({ ...f.deps, config: { ...f.deps.config, apiKey: undefined } }, f.actor,
    { legacyTrialId: 'unread-target' }, 'unread-invocation'), { code: 'EVALUATION_RECEIPT_READER_UNAVAILABLE' })
  assert.equal(f.rows.length, 0)
  assert.equal(f.calls.length, 0)
  assert.equal(f.signed.length, 0, 'operational reconciliation never requests spending delegation')
})

test('revoked or unavailable authority prevents even the operational evidence read', async () => {
  for (const invalidate of ['revoke', 'unavailable'] as const) {
    const f = evaluationFixture()
    let reads = 0
    f[invalidate]()
    await assert.rejects(reconcileToolGroupUsageEvidence({ ...f.deps,
      usageEvidenceReader: { source: 'ledger_operational_receipt_v1', read: async () => {
        reads += 1
        return { evidence: null, observedAt: new Date() }
      } } }, f.actor, { legacyTrialId: 'unread-target' }, 'unread-invocation'))
    assert.equal(reads, 0)
    assert.equal(f.calls.length, 0)
  }
})
