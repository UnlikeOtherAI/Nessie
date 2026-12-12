import { ToolGroupEvaluationReconciliationSchema, ToolGroupEvaluationReconcileBodySchema,
  type AuthorizedActionContext } from '@nessie/schemas'
import type { ToolGroupEvaluationDeps } from './tool-group-evaluation.js'
import { requireToolGroupEvaluationAuthority } from './tool-group-evaluation-authority.js'
import { readToolGroupEvaluation } from './tool-group-evaluation-store.js'
import { readEvaluationAttempt, readEvaluationCampaign } from './tool-group-evaluation-campaign-store.js'
import { reconcileToolGroupUsageEvidence } from './tool-group-usage-reconciliation.js'

/** Only a saved owned reference enters the trusted collector. Its private proof never leaves this service. */
export const reconcileToolGroupEvaluation = async (deps: ToolGroupEvaluationDeps, actor: AuthorizedActionContext,
  params: { campaignId?: string; trialId: string }, received: unknown) => {
  const { invocationId } = ToolGroupEvaluationReconcileBodySchema.parse(received)
  const admitted = await requireToolGroupEvaluationAuthority({ ...deps, actor, baseUrl: deps.config.baseUrl })
  let reference: { legacyTrialId: string } | { attemptId: string }
  if (params.campaignId) {
    await readEvaluationCampaign(deps.prisma, admitted.scope, params.campaignId)
    const row = await readEvaluationAttempt(deps.prisma, admitted.scope, params.campaignId, params.trialId)
    reference = { attemptId: row.id }
  } else {
    const row = await readToolGroupEvaluation(deps.prisma, admitted.scope, params.trialId)
    reference = { legacyTrialId: row.id }
  }
  const result = await (deps.reconcileUsage ?? reconcileToolGroupUsageEvidence)(deps, actor, reference, invocationId)
  return ToolGroupEvaluationReconciliationSchema.parse({ id: result.id, evidenceSha256: result.evidenceSha256,
    resolution: result.resolution, observedAt: result.observedAt.toISOString(), appended: result.appended })
}
