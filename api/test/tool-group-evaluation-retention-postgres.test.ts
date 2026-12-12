import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { classifyToolGroupUsageEvidence } from '../src/services/tool-group-usage-evidence.js'
import { appendToolGroupUsageEvidence, readToolGroupUsageTarget,
  TOOL_GROUP_USAGE_EVIDENCE_SOURCE } from '../src/services/tool-group-usage-evidence-store.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

for (const deleted of ['campaign', 'team', 'organization'] as const) {
  dbTest(`retained usage evidence permits ${deleted} content deletion without permitting new reconciliation`, async t => {
    const db = new PrismaClient()
    t.after(() => db.$disconnect())
    const organization = await db.organization.create({ data: { name: 'Evidence retention fixture' } })
    const project = await db.project.create({ data: { organizationId: organization.id, name: 'Retention fixture' } })
    const team = await db.team.create({ data: { projectId: project.id, name: 'Retention fixture' } })
    const scope = { organizationId: organization.id, teamId: team.id, createdByUserId: randomUUID() }
    const invocationId = randomUUID(), requestId = `tool-group-${randomUUID()}`
    const local = await db.tokenLedgerEvent.create({ data: { inferenceInvocationId: invocationId,
      organizationId: organization.id, teamId: team.id, userId: scope.createdByUserId, actorId: scope.createdByUserId,
      requestId, provider: 'alibaba', model: 'qwen3.8-27b', operationType: 'chat', occurredAt: new Date() } })
    const campaign = await db.toolGroupEvaluationCampaign.create({ data: { ...scope, suiteId: 'core-v1',
      bankHash: 'a'.repeat(64), lineage: { kind: 'initial' }, manifest: {}, plannedSelectors: [{}] } })
    const attempt = await db.toolGroupEvaluationAttempt.create({ data: { ...scope, campaignId: campaign.id,
      trialId: randomUUID(), selector: {}, state: 'unknown', invocationIds: [invocationId], usageEventIds: [local.id],
      journal: [{ type: 'inference_finished', receipts: [{ invocationId, requestId }] }] } })
    const target = await readToolGroupUsageTarget(db, scope, { attemptId: attempt.id }, invocationId)
    const input = { target, proof: classifyToolGroupUsageEvidence(target, null),
      source: TOOL_GROUP_USAGE_EVIDENCE_SOURCE, observedAt: new Date(), auditRequestId: randomUUID() }
    const retained = await appendToolGroupUsageEvidence(db, input)
    assert.equal(await db.auditLog.count({ where: { resourceId: retained.id } }), 1)
    await assert.rejects(appendToolGroupUsageEvidence(db, { ...input,
      target: { ...target, createdByUserId: randomUUID() } }))
    if (deleted === 'campaign') await db.toolGroupEvaluationCampaign.delete({ where: { id: campaign.id } })
    if (deleted === 'team') await db.team.delete({ where: { id: team.id } })
    if (deleted === 'organization') await db.organization.delete({ where: { id: organization.id } })
    assert.equal(await db.toolGroupEvaluationAttempt.findUnique({ where: { id: attempt.id } }), null)
    const after = await db.toolGroupEvaluationUsageEvidence.findUniqueOrThrow({ where: { id: retained.id } })
    assert.equal(after.evidenceSha256, retained.evidenceSha256)
    assert.deepEqual(after.proof, retained.proof)
    await assert.rejects(appendToolGroupUsageEvidence(db, input), { code: 'EVALUATION_USAGE_NOT_FOUND' })
    await assert.rejects(db.toolGroupEvaluationUsageEvidence.update({ where: { id: retained.id },
      data: { resolution: 'settled' } }))
    await assert.rejects(db.toolGroupEvaluationUsageEvidence.delete({ where: { id: retained.id } }))
  })
}
