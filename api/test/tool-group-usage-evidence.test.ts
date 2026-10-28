import assert from 'node:assert/strict'
import test from 'node:test'
import { classifyToolGroupUsageEvidence, classifyToolGroupUsageEvidenceSet, toolGroupUsageEvidenceDigest,
  type ToolGroupLedgerEvidence, type ToolGroupUsageTarget } from '../src/services/tool-group-usage-evidence.js'

const target: ToolGroupUsageTarget = {
  legacyTrialId: 'trial-row', organizationId: 'org', teamId: 'team', createdByUserId: 'creator',
  invocationId: 'invocation', usageEventId: 'local-event', requestId: 'per-turn', outerRequestId: 'outer-request',
  service: 'alibaba', model: 'qwen3.8-27b',
}
const evidence = (): ToolGroupLedgerEvidence => ({
  organizationId: target.organizationId, teamId: target.teamId, createdByUserId: target.createdByUserId,
  requestId: 'per-turn', dispatchId: 'pd_test', service: target.service, model: target.model,
  dispatchStatus: 'metered', originalReceiptId: 'le_pd_test', correctionChainComplete: true,
  invocationComplete: true, dispatchComplete: true,
  receipts: [{ id: 'le_pd_test', supersedesReceiptId: null, service: target.service, model: target.model,
    billingStatus: 'metered', costProvenance: 'provider_actual',
    inputTokens: 1592, cachedInputTokens: 4096, outputTokens: 2048,
    rawActualCost: '0.008988000000000000', currency: 'USD' }],
})

test('only an exact terminal Ledger receipt resolves usage and preserves exact cost strings', () => {
  const proof = classifyToolGroupUsageEvidence(target, evidence())
  assert.equal(proof.resolution, 'settled')
  assert.equal(proof.correlation, 'exact_request')
  assert.deepEqual(proof.usage, { inputTokens: 1592, cacheReadTokens: 4096, outputTokens: 2048 })
  assert.deepEqual(proof.providerCost, { amount: '0.008988000000000000', currency: 'USD' })
  assert.deepEqual(proof.receiptChain, ['le_pd_test'])
})

test('a complete residual receipt within a historical outer request cohort stays unknown', () => {
  const receipt = evidence()
  receipt.requestId = target.outerRequestId
  const proof = classifyToolGroupUsageEvidence(target, receipt)
  assert.equal(proof.resolution, 'unknown')
  assert.equal(proof.correlation, 'request_cohort')
  assert.equal(proof.usage, null)
  assert.equal(proof.providerCost, null)
  assert.equal(proof.reason, 'LEDGER_INVOCATION_CORRELATION_UNPROVEN')
})

test('absent receipts and pending or unresolved dispatches cannot manufacture usage or zero cost', () => {
  assert.equal(classifyToolGroupUsageEvidence(target, null).resolution, 'unknown')
  for (const dispatchStatus of ['pending', 'unresolved', 'not_dispatched']) {
    const proof = classifyToolGroupUsageEvidence(target, { ...evidence(), dispatchStatus })
    assert.equal(proof.resolution, 'unknown')
    assert.equal(proof.usage, null)
    assert.equal(proof.providerCost, null)
  }
  const unknown = evidence()
  Object.assign(unknown.receipts[0]!, { inputTokens: 0, cachedInputTokens: 0, outputTokens: 0,
    billingStatus: 'unresolved_usage', costProvenance: 'provider_catalog_estimate', rawActualCost: null })
  assert.equal(classifyToolGroupUsageEvidence(target, unknown).resolution, 'unknown')
})

test('service, model and exact request mismatches remain unknown', () => {
  for (const changed of [{ service: 'vercel' }, { model: 'another-model' }, { requestId: 'another-request' },
    { organizationId: 'other-org' }, { teamId: 'other-team' }, { createdByUserId: 'other-user' },
    { dispatchId: 'private content\n' }]) {
    assert.equal(classifyToolGroupUsageEvidence(target, { ...evidence(), ...changed }).resolution, 'unknown')
  }
})

test('an append-only complete correction chain selects its terminal usage without rewriting the original', () => {
  const receipt = evidence()
  receipt.receipts.push({ ...receipt.receipts[0]!, id: 'le_correction', supersedesReceiptId: 'le_pd_test', outputTokens: 10 })
  const before = structuredClone(receipt)
  const proof = classifyToolGroupUsageEvidence(target, receipt)
  assert.equal(proof.resolution, 'settled')
  assert.equal(proof.receiptId, 'le_correction')
  assert.equal(proof.usage?.outputTokens, 10)
  assert.deepEqual(proof.receiptChain, ['le_pd_test', 'le_correction'])
  assert.deepEqual(receipt, before)
  receipt.correctionChainComplete = false
  assert.equal(classifyToolGroupUsageEvidence(target, receipt).resolution, 'unknown')
  receipt.correctionChainComplete = true
  receipt.receipts[1]!.supersedesReceiptId = 'different-receipt'
  assert.equal(classifyToolGroupUsageEvidence(target, receipt).resolution, 'unknown')
})

test('incomplete, negative and fractional usage never settles', () => {
  for (const value of [null, -1, 0.5, Number.NaN, Number.POSITIVE_INFINITY, Number.MAX_SAFE_INTEGER + 1]) {
    const receipt = evidence()
    receipt.receipts[0]!.inputTokens = value
    assert.equal(classifyToolGroupUsageEvidence(target, receipt).resolution, 'unknown')
  }
})

test('complete token counts cannot settle absent or malformed actual cost', () => {
  for (const amount of [null, '-0.1', 'NaN', '1e-3']) {
    const receipt = evidence()
    receipt.receipts[0]!.rawActualCost = amount
    const proof = classifyToolGroupUsageEvidence(target, receipt)
    assert.equal(proof.resolution, 'unknown')
    assert.equal(proof.reason, 'LEDGER_ACTUAL_COST_UNSETTLED')
    assert.equal(proof.usage, null)
    assert.equal(proof.providerCost, null)
  }
  const zero = evidence()
  zero.receipts[0]!.rawActualCost = '0.000000000000000000'
  assert.equal(classifyToolGroupUsageEvidence(target, zero).providerCost?.amount, '0.000000000000000000')
})

test('authoritative invocation and dispatch completeness are each required despite complete tokens and cost', () => {
  for (const field of ['invocationComplete', 'dispatchComplete'] as const) {
    const receipt = evidence()
    receipt[field] = false
    const proof = classifyToolGroupUsageEvidence(target, receipt)
    assert.equal(proof.resolution, 'unknown')
    assert.equal(proof.usage, null)
    assert.equal(proof.providerCost, null)
    assert.equal(classifyToolGroupUsageEvidenceSet(target, [receipt]).resolution, 'unknown')
  }
})

test('evidence digest is stable for the same immutable fact and changes across targets or new receipts', () => {
  const proof = classifyToolGroupUsageEvidence(target, evidence())
  const digest = toolGroupUsageEvidenceDigest(target, proof)
  assert.equal(digest, toolGroupUsageEvidenceDigest({ ...target }, structuredClone(proof)))
  assert.notEqual(digest, toolGroupUsageEvidenceDigest({ ...target, legacyTrialId: 'other-trial' }, proof))
  assert.notEqual(digest, toolGroupUsageEvidenceDigest(target, { ...proof, receiptId: 'new-receipt' }))
})

test('all physical attempts must settle, including an unsuccessful earlier key', () => {
  const first = evidence(), second = evidence()
  second.dispatchId = 'pd_second'; second.originalReceiptId = 'le_pd_second'
  second.receipts[0]!.id = 'le_pd_second'
  first.dispatchStatus = 'pending'; first.receipts = []
  const unknown = classifyToolGroupUsageEvidenceSet(target, [first, second])
  assert.equal(unknown.resolution, 'unknown')
  assert.equal(unknown.usage, null)
  assert.equal(unknown.providerCost, null)
  assert.equal(unknown.physicalAttempts.length, 2)
  first.dispatchStatus = 'metered'; first.receipts = evidence().receipts
  const settled = classifyToolGroupUsageEvidenceSet(target, [first, second])
  assert.equal(settled.resolution, 'settled')
  assert.deepEqual(settled.usage, { inputTokens: 3184, cacheReadTokens: 8192, outputTokens: 4096 })
  assert.equal(settled.providerCost?.amount, '0.017976000000000000')
  assert.equal(classifyToolGroupUsageEvidenceSet(target, [first, first]).resolution, 'unknown')
})
