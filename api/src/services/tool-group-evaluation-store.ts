import type { Prisma, PrismaClient, ToolGroupEvaluationTrial } from '@prisma/client'
import { ToolGroupEvaluationRecordSchema, type ToolGroupEvaluationSelector } from '@nessie/schemas'

import { ToolGroupEvaluationError, type toolGroupEvaluationScope } from './tool-group-evaluation-authority.js'

type Scope = Pick<ReturnType<typeof toolGroupEvaluationScope>, 'organizationId' | 'teamId' | 'createdByUserId'>
const scopeColumns = ({ organizationId, teamId, createdByUserId }: Scope) => ({
  organizationId, teamId, createdByUserId,
})
export const evaluationJson = (value: unknown): Prisma.InputJsonValue =>
  JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue

export const toolGroupEvaluationRecord = (row: ToolGroupEvaluationTrial) => ToolGroupEvaluationRecordSchema.parse({
  selector: { bankHash: row.bankHash, caseId: row.caseId, variantId: row.variantId,
    modelPreset: row.modelPreset, repeat: row.repeat, trialId: row.trialId },
  state: row.state === 'started' ? 'running_or_unknown' : row.state,
  startedAt: row.startedAt.toISOString(), finishedAt: row.finishedAt?.toISOString() ?? null,
  sourceRevision: row.sourceRevision, journal: row.journal, result: row.result,
  failureCode: row.failureCode, meteringStatus: row.meteringStatus,
  invocationIds: row.invocationIds, usageEventIds: row.usageEventIds,
})

export const readToolGroupEvaluation = async (prisma: PrismaClient, scope: Scope, trialId: string) => {
  const row = await prisma.toolGroupEvaluationTrial.findFirst({ where: { ...scopeColumns(scope), trialId } })
  if (!row) throw new ToolGroupEvaluationError('EVALUATION_NOT_FOUND', 'This trial is unavailable in your selected team.', 404)
  return row
}

/** UNIQUE(org, team, trial) is the before-spend claim across every API replica. Never reclaim it on a clock. */
export const claimToolGroupEvaluation = async (prisma: PrismaClient, scope: Scope,
  selector: ToolGroupEvaluationSelector, sourceRevision: string | null) => {
  const inserted = await prisma.toolGroupEvaluationTrial.createMany({
    data: [{ ...scopeColumns(scope), ...selector, sourceRevision }],
    skipDuplicates: true })
  const row = await readToolGroupEvaluation(prisma, scope, selector.trialId)
  if (['bankHash', 'caseId', 'variantId', 'modelPreset', 'repeat'].some(key =>
    row[key as keyof ToolGroupEvaluationTrial] !== selector[key as keyof ToolGroupEvaluationSelector])) {
    throw new ToolGroupEvaluationError('EVALUATION_SELECTOR_CONFLICT', 'The stable trial identity names a different selector.', 409)
  }
  return { claimed: inserted.count === 1, row }
}

export const writeToolGroupEvaluation = async (prisma: PrismaClient, row: ToolGroupEvaluationTrial,
  data: Prisma.ToolGroupEvaluationTrialUpdateManyMutationInput) => {
  const updated = await prisma.toolGroupEvaluationTrial.updateMany({ where: {
    id: row.id, organizationId: row.organizationId, teamId: row.teamId,
    createdByUserId: row.createdByUserId, state: 'started',
  }, data })
  if (updated.count !== 1) throw new ToolGroupEvaluationError('EVALUATION_CLAIM_LOST', 'The trial claim cannot be updated.', 409)
}
