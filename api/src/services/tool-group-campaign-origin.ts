import type { Prisma, RunBillingOrigin, ToolGroupEvaluationCampaign } from '@prisma/client'
import type { toolGroupEvaluationScope } from './tool-group-evaluation-authority.js'
import { ToolGroupEvaluationError } from './tool-group-evaluation-authority.js'

type Scope = ReturnType<typeof toolGroupEvaluationScope>
const equalScope = (origin: RunBillingOrigin, scope: Scope) => origin.organizationId === scope.organizationId
  && origin.teamId === scope.teamId && origin.projectId === null
  && origin.uoaOrgId === scope.identity.organizationId && origin.uoaTeamId === scope.identity.teamId
  && origin.ownerSubject === scope.identity.subject

/** Named machine admission from the real persisted campaign; no Run or run.execute queue row is created. */
export const captureCampaignBillingOrigin = async (tx: Prisma.TransactionClient,
  campaign: ToolGroupEvaluationCampaign, scope: Scope): Promise<void> => {
  const persisted = await tx.toolGroupEvaluationCampaign.findFirst({ where: { id: campaign.id,
    organizationId: scope.organizationId, teamId: scope.teamId, createdByUserId: scope.createdByUserId } })
  if (!persisted || persisted.createdAt.getTime() !== campaign.createdAt.getTime()) {
    throw new ToolGroupEvaluationError('EVALUATION_FUNDING_ORIGIN_REQUIRED', 'A saved owned campaign is required.', 409)
  }
  let budgetRunId = persisted.id
  const lineage = campaign.lineage as { kind?: string; campaignId?: string }
  if (lineage.kind === 'campaign') {
    const parent = await tx.runBillingOrigin.findUnique({ where: { runId: lineage.campaignId! } })
    // Canonical UOA can carry current+root only. An intermediate parent cap cannot be discarded.
    if (!parent || !equalScope(parent, scope) || parent.budgetRunId !== parent.runId) {
      throw new ToolGroupEvaluationError('EVALUATION_FUNDING_ANCESTRY_UNSUPPORTED',
        'The parent has no compatible original funding scope.', 409)
    }
    budgetRunId = parent.runId
  }
  await tx.runBillingOrigin.createMany({ data: [{ runId: campaign.id,
    organizationId: campaign.organizationId, teamId: campaign.teamId, projectId: null,
    uoaOrgId: scope.identity.organizationId, uoaTeamId: scope.identity.teamId,
    ownerSubject: scope.identity.subject, admittedAt: campaign.createdAt, budgetRunId,
  }], skipDuplicates: true })
  const saved = await tx.runBillingOrigin.findUnique({ where: { runId: campaign.id } })
  if (!saved || !equalScope(saved, scope) || saved.budgetRunId !== budgetRunId
    || saved.admittedAt.getTime() !== campaign.createdAt.getTime()) {
    throw new ToolGroupEvaluationError('EVALUATION_FUNDING_ORIGIN_CONFLICT', 'The campaign funding origin differs.', 409)
  }
}
