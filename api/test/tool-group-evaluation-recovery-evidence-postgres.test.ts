import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { createToolGroupEvaluationCampaign, getToolGroupEvaluationCampaign, getToolGroupEvaluationAttempt,
  runToolGroupEvaluationCampaignTrial } from '../src/services/tool-group-evaluation-campaigns.js'
import { reconcileToolGroupUsageEvidence } from '../src/services/tool-group-usage-reconciliation.js'
import { TOOL_GROUP_USAGE_EVIDENCE_SOURCE } from '../src/services/tool-group-usage-evidence-store.js'
import type { ToolGroupLedgerEvidence } from '../src/services/tool-group-usage-evidence.js'
import { recoveryFixture, overlapBarrier,
  recoveryCreditBudgetIntent } from './support/tool-group-evaluation-recovery.fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('SCRIPTED fresh-authorized wrong creators and teams cannot read or run another campaign claim', async t => {
  const f = await recoveryFixture(t)
  const campaign = await createToolGroupEvaluationCampaign(f.deps(f.first), f.actor,
    { suiteId: 'core-v1', lineage: { kind: 'initial' }, trialIds: [f.selector.trialId],
      creditBudgetIntent: recoveryCreditBudgetIntent })
  assert.equal(campaign.funding.state, 'ready')
  const attempt = await runToolGroupEvaluationCampaignTrial(f.deps(f.first), f.actor, campaign.campaignId,
    { trialId: f.selector.trialId })
  const saved = await f.second.toolGroupEvaluationAttempt.findUniqueOrThrow({ where: { id: attempt.attemptId } })
  for (const kind of ['creator', 'team'] as const) {
    const other = await f.additionalActor(kind)
    for (const action of [
      () => getToolGroupEvaluationCampaign(f.deps(f.second), other, campaign.campaignId),
      () => getToolGroupEvaluationAttempt(f.deps(f.second), other, campaign.campaignId, f.selector.trialId),
      () => runToolGroupEvaluationCampaignTrial(f.deps(f.second), other, campaign.campaignId,
        { trialId: f.selector.trialId }),
    ]) await assert.rejects(action(), { code: 'EVALUATION_NOT_FOUND' })
    await assert.rejects(reconcileToolGroupUsageEvidence({ ...f.deps(f.second), usageEvidenceReader: {
      source: TOOL_GROUP_USAGE_EVIDENCE_SOURCE, read: async () => {
        throw new Error('A foreign scope must not reach the authoritative receipt reader')
      },
    } }, other, { attemptId: attempt.attemptId }, attempt.invocationIds[0]!),
    { code: 'EVALUATION_USAGE_NOT_FOUND' })
  }
  assert.deepEqual(await f.second.toolGroupEvaluationAttempt.findUnique({ where: { id: attempt.attemptId } }), saved)
  assert.equal(f.calls.length, 1)
})

// Scalar evidence survives fixture content cleanup. The disposable database
// owns its lifetime; neither teardown nor reconciliation deletes evidence.
dbTest('SCRIPTED overlapping reconciliation appends one audited fact and leaves the original attempt unknown', async t => {
  const f = await recoveryFixture(t)
  const campaign = await createToolGroupEvaluationCampaign(f.deps(f.first), f.actor,
    { suiteId: 'core-v1', lineage: { kind: 'initial' }, trialIds: [f.selector.trialId],
      creditBudgetIntent: recoveryCreditBudgetIntent })
  assert.equal(campaign.funding.state, 'ready')
  // A terminal response with incomplete counts produces a real local usage row,
  // an immutable unknown attempt, and the exact request/invocation correlation.
  f.control.usage = { inputTokens: 80 }
  const original = await runToolGroupEvaluationCampaignTrial(f.deps(f.first), f.actor, campaign.campaignId,
    { trialId: f.selector.trialId })
  assert.equal(original.state, 'unknown')
  const saved = await f.first.toolGroupEvaluationAttempt.findUniqueOrThrow({ where: { id: original.attemptId } })
  const invocationId = original.invocationIds[0]!
  const local = await f.first.tokenLedgerEvent.findUniqueOrThrow({ where: { inferenceInvocationId: invocationId } })
  const barrier = overlapBarrier(2)
  const receiptId = `receipt_${randomUUID()}`
  const dispatchId = `dispatch_${randomUUID()}`
  const reader = { source: TOOL_GROUP_USAGE_EVIDENCE_SOURCE, read: async (target: {
    organizationId: string; teamId: string; createdByUserId: string; requestId: string; service: string; model: string
  }) => {
    await barrier.wait()
    const evidence: ToolGroupLedgerEvidence = { ...f.scope, requestId: target.requestId,
      service: target.service, model: target.model, dispatchId,
      invocationComplete: true, dispatchComplete: true,
      dispatchStatus: 'metered', originalReceiptId: receiptId, correctionChainComplete: true,
      receipts: [{ id: receiptId, supersedesReceiptId: null, service: target.service, model: target.model,
        billingStatus: 'metered', costProvenance: 'provider_actual', inputTokens: 80, cachedInputTokens: 0,
        outputTokens: 3, rawActualCost: '0.000001', currency: 'USD' }] }
    return { evidence: [evidence], observedAt: new Date() }
  } }
  const reference = { attemptId: original.attemptId }
  const [left, right] = await Promise.all([
    reconcileToolGroupUsageEvidence({ ...f.deps(f.first), usageEvidenceReader: reader },
      f.actor, reference, invocationId),
    reconcileToolGroupUsageEvidence({ ...f.deps(f.second), usageEvidenceReader: reader },
      f.actor, reference, invocationId),
  ])
  assert.equal(barrier.arrivals, 2)
  assert.equal(Number(left.appended) + Number(right.appended), 1)
  assert.equal(left.id, right.id)
  assert.equal(left.resolution, 'settled')
  assert.equal(await f.first.toolGroupEvaluationUsageEvidence.count({ where: { attemptId: original.attemptId } }), 1)
  assert.equal(await f.first.auditLog.count({ where: { organizationId: f.scope.organizationId,
    action: 'inference.evaluation.usage_evidence_appended', resourceId: left.id } }), 1)
  assert.deepEqual(await f.second.toolGroupEvaluationAttempt.findUnique({ where: { id: original.attemptId } }), saved)
  assert.deepEqual(await f.second.tokenLedgerEvent.findUnique({ where: { id: local.id } }), local)
  const replay = await runToolGroupEvaluationCampaignTrial(f.deps(f.second), f.actor, campaign.campaignId,
    { trialId: f.selector.trialId })
  assert.equal(replay.state, 'unknown')
  assert.equal(f.calls.length, 1)
})
