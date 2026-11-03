import { Prisma, type PrismaClient } from '@prisma/client'
import { writeAuditEntryInTransaction } from '@nessie/db'
import { ToolGroupEvaluationError } from './tool-group-evaluation-authority.js'
import { toolGroupUsageEvidenceDigest, type ToolGroupUsageProof, type ToolGroupUsageReference,
  type ToolGroupUsageTarget } from './tool-group-usage-evidence.js'

type Scope = Pick<ToolGroupUsageTarget, 'organizationId' | 'teamId' | 'createdByUserId'>
type Client = PrismaClient | Prisma.TransactionClient
export const TOOL_GROUP_USAGE_EVIDENCE_SOURCE = 'ledger_operational_receipt_v1' as const

const object = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null
const receipts = (journal: unknown, result: unknown): Record<string, unknown>[] => {
  const events = Array.isArray(journal) ? journal : []
  const fromJournal = events.flatMap(event => {
    const row = object(event)
    return row?.type === 'inference_finished' && Array.isArray(row.receipts) ? row.receipts : []
  })
  const fromResult = object(result)?.invocations
  return [...fromJournal, ...(Array.isArray(fromResult) ? fromResult : [])]
    .map(object).filter((row): row is Record<string, unknown> => row !== null)
}

/** All invocation, request and usage-event IDs are read from the owned claim. */
export const readToolGroupUsageTarget = async (prisma: Client, scope: Scope,
  reference: ToolGroupUsageReference, invocationId: string): Promise<ToolGroupUsageTarget> => {
  if (Boolean(reference.legacyTrialId) === Boolean(reference.attemptId)) {
    throw new ToolGroupEvaluationError('EVALUATION_USAGE_TARGET_INVALID', 'Choose exactly one saved evaluation.', 400)
  }
  const owned = { organizationId: scope.organizationId, teamId: scope.teamId, createdByUserId: scope.createdByUserId }
  const ref: ToolGroupUsageReference = reference.legacyTrialId
    ? { legacyTrialId: reference.legacyTrialId } : { attemptId: reference.attemptId! }
  const select = { id: true, invocationIds: true, usageEventIds: true, journal: true, result: true } as const
  const row = reference.legacyTrialId
    ? await prisma.toolGroupEvaluationTrial.findFirst({ where: { ...owned, id: reference.legacyTrialId }, select })
    : await prisma.toolGroupEvaluationAttempt.findFirst({ where: { ...owned, id: reference.attemptId }, select })
  if (!row || !row.invocationIds.includes(invocationId)) {
    throw new ToolGroupEvaluationError('EVALUATION_USAGE_NOT_FOUND', 'The saved invocation is unavailable in your selected team.', 404)
  }
  const local = await prisma.tokenLedgerEvent.findUnique({ where: { inferenceInvocationId: invocationId }, select: {
    id: true, organizationId: true, teamId: true, userId: true, requestId: true, correlationId: true,
    provider: true, model: true,
  } })
  const saved = receipts(row.journal, row.result)
  const requests = [...new Set(saved.filter(receipt => receipt.invocationId === invocationId)
    .map(receipt => receipt.requestId).filter((id): id is string => typeof id === 'string' && id.length > 0))]
  if (!local || local.organizationId !== scope.organizationId || local.teamId !== scope.teamId
    || local.userId !== scope.createdByUserId || !row.usageEventIds.includes(local.id) || requests.length !== 1
    || saved.some(receipt => receipt.requestId === requests[0] && receipt.invocationId !== invocationId)) {
    throw new ToolGroupEvaluationError('EVALUATION_USAGE_CORRELATION_UNPROVEN', 'The saved invocation has no unique usage reference.', 409)
  }
  return { ...owned, ...ref, invocationId, usageEventId: local.id, requestId: requests[0]!,
    outerRequestId: local.correlationId ?? local.requestId, service: local.provider, model: local.model }
}

/** A duplicate observation appends neither another evidence row nor another audit entry. */
export const appendToolGroupUsageEvidence = async (prisma: PrismaClient, input: {
  target: ToolGroupUsageTarget; proof: ToolGroupUsageProof
  source: typeof TOOL_GROUP_USAGE_EVIDENCE_SOURCE; observedAt: Date; auditRequestId: string
}, audit = writeAuditEntryInTransaction) => prisma.$transaction(async tx => {
  const { target, proof } = input
  const parentTable = target.legacyTrialId
    ? Prisma.sql`tool_group_evaluation_trials` : Prisma.sql`tool_group_evaluation_attempts`
  // Retained scalar evidence has no content-parent FK. Lock the still-owned
  // parent explicitly so deletion cannot race this final authorization read.
  const parent = await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`
    SELECT id FROM ${parentTable}
    WHERE id = ${target.legacyTrialId ?? target.attemptId}::uuid
      AND organization_id = ${target.organizationId}::uuid
      AND team_id = ${target.teamId}::uuid AND created_by_user_id = ${target.createdByUserId}::uuid
    FOR KEY SHARE
  `)
  if (parent.length !== 1) {
    throw new ToolGroupEvaluationError('EVALUATION_USAGE_NOT_FOUND', 'The saved evaluation is no longer available.', 404)
  }
  const current = await readToolGroupUsageTarget(tx, target, target, target.invocationId)
  if ((Object.keys(current) as Array<keyof ToolGroupUsageTarget>).some(key => current[key] !== target[key])
    || proof.invocationId !== target.invocationId
    || proof.usageEventId !== target.usageEventId || proof.requestId !== target.requestId
    || proof.service !== target.service || proof.model !== target.model
    || input.source !== TOOL_GROUP_USAGE_EVIDENCE_SOURCE || !Number.isFinite(input.observedAt.getTime())) {
    throw new ToolGroupEvaluationError('EVALUATION_USAGE_TARGET_CHANGED', 'The saved usage reference changed.', 409)
  }
  const evidenceSha256 = toolGroupUsageEvidenceDigest(target, proof)
  const inserted = await tx.toolGroupEvaluationUsageEvidence.createMany({ data: [{
    organizationId: target.organizationId, teamId: target.teamId, createdByUserId: target.createdByUserId,
    legacyTrialId: target.legacyTrialId ?? null, attemptId: target.attemptId ?? null,
    invocationId: target.invocationId, source: input.source, evidenceSha256,
    resolution: proof.resolution, proof: proof as unknown as Prisma.InputJsonValue, observedAt: input.observedAt,
  }], skipDuplicates: true })
  const row = await tx.toolGroupEvaluationUsageEvidence.findUniqueOrThrow({
    where: { source_evidenceSha256: { source: input.source, evidenceSha256 } },
  })
  if (inserted.count === 1) await audit(tx, {
    organizationId: target.organizationId, teamId: target.teamId,
    actorType: 'user', actorId: target.createdByUserId,
    action: 'inference.evaluation.usage_evidence_appended', resourceType: 'tool_group_evaluation_usage_evidence',
    resourceId: row.id, outcome: 'success', requestId: input.auditRequestId,
    metadata: { invocationId: target.invocationId, usageEventId: target.usageEventId,
      source: input.source, evidenceSha256, resolution: proof.resolution, reason: proof.reason,
      legacyTrialId: target.legacyTrialId ?? null, attemptId: target.attemptId ?? null },
  })
  return { id: row.id, evidenceSha256: row.evidenceSha256, resolution: row.resolution,
    proof: row.proof, observedAt: row.observedAt, appended: inserted.count === 1 }
})
