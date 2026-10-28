import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { classifyToolGroupUsageEvidence, toolGroupUsageEvidenceDigest,
  type ToolGroupLedgerEvidence } from '../src/services/tool-group-usage-evidence.js'
import { appendToolGroupUsageEvidence, readToolGroupUsageTarget,
  TOOL_GROUP_USAGE_EVIDENCE_SOURCE } from '../src/services/tool-group-usage-evidence-store.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

// The immutable audit fixture is retained in its own random namespace. Run on
// the focused gate's disposable migrated database, removed after verification.
dbTest('usage evidence appends once across replicas, audits atomically and preserves original unknown rows', async t => {
  const first = new PrismaClient(), second = new PrismaClient()
  t.after(async () => { await first.$disconnect(); await second.$disconnect() })
  const organization = await first.organization.create({ data: { name: 'Immutable usage evidence fixture' } })
  const project = await first.project.create({ data: { organizationId: organization.id, name: 'Usage evidence fixture' } })
  const team = await first.team.create({ data: { projectId: project.id, name: 'Usage evidence fixture' } })
  const scope = { organizationId: organization.id, teamId: team.id, createdByUserId: randomUUID() }
  const invocationId = randomUUID(), usageEventId = randomUUID()
  const requestId = `tool-group-${randomUUID()}`, outerRequestId = randomUUID()
  const local = await first.tokenLedgerEvent.create({ data: {
    id: usageEventId, inferenceInvocationId: invocationId, organizationId: scope.organizationId,
    teamId: scope.teamId, userId: scope.createdByUserId, actorId: scope.createdByUserId,
    provider: 'alibaba', model: 'qwen3.8-27b', operationType: 'chat', requestId: outerRequestId, occurredAt: new Date(),
  } })
  const original = await first.toolGroupEvaluationTrial.create({ data: {
    ...scope, trialId: randomUUID(), bankHash: 'f'.repeat(64), caseId: 'usage-fixture', variantId: 'synthetic',
    modelPreset: 'qwen3.8-27b', repeat: 1, state: 'unknown', meteringStatus: 'unknown',
    invocationIds: [invocationId], usageEventIds: [usageEventId],
    journal: [{ type: 'inference_finished', receipts: [{ invocationId, requestId }] }],
  } })
  const reference = { legacyTrialId: original.id }
  const target = await readToolGroupUsageTarget(first, scope, reference, invocationId)
  const unknown = classifyToolGroupUsageEvidence(target, null)
  const input = { target, proof: unknown, source: TOOL_GROUP_USAGE_EVIDENCE_SOURCE,
    observedAt: new Date(), auditRequestId: randomUUID() }
  const [left, right] = await Promise.all([
    appendToolGroupUsageEvidence(first, input), appendToolGroupUsageEvidence(second, input),
  ])
  assert.equal(Number(left.appended) + Number(right.appended), 1)
  assert.equal(left.id, right.id)
  const receipt: ToolGroupLedgerEvidence = { ...scope, requestId, service: target.service, model: target.model,
    dispatchId: 'pd_usage_fixture', dispatchStatus: 'metered', originalReceiptId: 'le_pd_usage_fixture',
    invocationComplete: true, dispatchComplete: true,
    correctionChainComplete: true, receipts: [{ id: 'le_pd_usage_fixture', supersedesReceiptId: null,
      service: target.service, model: target.model, billingStatus: 'metered', costProvenance: 'provider_actual',
      inputTokens: 1592, cachedInputTokens: 4096, outputTokens: 2048,
      rawActualCost: '0.008988000000000000', currency: 'USD' }] }
  const settled = await appendToolGroupUsageEvidence(first, { ...input,
    proof: classifyToolGroupUsageEvidence(target, receipt), observedAt: new Date() })
  assert.equal(settled.resolution, 'settled')
  assert.notEqual(settled.id, left.id)
  assert.deepEqual(await first.toolGroupEvaluationTrial.findUnique({ where: { id: original.id } }), original)
  assert.deepEqual(await first.tokenLedgerEvent.findUnique({ where: { id: local.id } }), local)
  assert.equal(await first.auditLog.count({ where: { organizationId: organization.id,
    action: 'inference.evaluation.usage_evidence_appended' } }), 2)

  const failedProof = { ...unknown, reason: 'SYNTHETIC_AUDIT_ROLLBACK' }
  await assert.rejects(appendToolGroupUsageEvidence(first, { ...input, proof: failedProof },
    async () => { throw new Error('Synthetic audit append failure') }))
  assert.equal(await first.toolGroupEvaluationUsageEvidence.count({ where: {
    source: input.source, evidenceSha256: toolGroupUsageEvidenceDigest(target, failedProof),
  } }), 0)
  await assert.rejects(first.toolGroupEvaluationUsageEvidence.update({ where: { id: left.id }, data: { resolution: 'settled' } }))
  await assert.rejects(first.toolGroupEvaluationUsageEvidence.delete({ where: { id: left.id } }))
  await assert.rejects(readToolGroupUsageTarget(first, { ...scope, createdByUserId: randomUUID() }, reference, invocationId),
    { code: 'EVALUATION_USAGE_NOT_FOUND' })
  assert.equal((await first.toolGroupEvaluationUsageEvidence.findUnique({ where: { id: left.id } }))?.resolution, 'unknown')
})
