import type { PrismaClient } from '@prisma/client'
import type { ModelConfig } from '@nessie/config'
import { ToolGroupEvaluationSelectorSchema, type AuthorizedActionContext } from '@nessie/schemas'
import { checkBudget, createInferenceService, recordInferenceUsage, type LedgerIdentityService } from '@nessie/runtime'
import { assertLedgerModelAdmittedForTeam } from '@nessie/team-admin'
import { evaluateToolGroupTrial, getToolGroupEvaluationManifest } from '@nessie/worker/tool-groups'

import { requireToolGroupEvaluationAuthority, toolGroupEvaluationScope,
  ToolGroupEvaluationError } from './tool-group-evaluation-authority.js'
import { readToolGroupEvaluation, toolGroupEvaluationRecord } from './tool-group-evaluation-store.js'

export type ToolGroupEvaluationDeps = {
  prisma: PrismaClient
  config: ModelConfig
  ledgerIdentity: LedgerIdentityService | null
  sourceRevision?: string | null
  authorize: Parameters<typeof requireToolGroupEvaluationAuthority>[0]['authorize']
  createInference?: typeof createInferenceService
  recordUsage?: typeof recordInferenceUsage
  validateModel?: typeof assertLedgerModelAdmittedForTeam
  budget?: typeof checkBudget
  evaluate?: typeof evaluateToolGroupTrial
  reconcileUsage?: typeof import('./tool-group-usage-reconciliation.js').reconcileToolGroupUsageEvidence
  usageEvidenceReader?: import('./tool-group-usage-reconciliation.js').ToolGroupUsageEvidenceReader
  suites?: () => import('./tool-group-evaluation-suites.js').EvaluationSuiteDefinition[]
  scriptedCampaignExposureAuthority?: import('./tool-group-campaign-exposure.js').ScriptedCampaignExposureAuthority
  campaignBudgetClient?: NonNullable<ReturnType<typeof import('@nessie/runtime').createNativeBudgetClientFromEnv>>
  prepareCampaignFunding?: (context: import('./tool-group-campaign-funding-types.js').CampaignFundingContext) =>
    Promise<import('./tool-group-campaign-funding-types.js').CampaignPolicyReceipt>
  assertCampaignSpendReady?: (context: import('./tool-group-campaign-funding-types.js').CampaignFundingContext) =>
    Promise<import('./tool-group-campaign-funding-types.js').CampaignPolicyReceipt>
}

const authority = (deps: ToolGroupEvaluationDeps, actor: AuthorizedActionContext, spend = false) =>
  requireToolGroupEvaluationAuthority({ ...deps, actor, baseUrl: deps.config.baseUrl, spend })

export const readToolGroupEvaluationManifest = async (
  deps: ToolGroupEvaluationDeps, actor: AuthorizedActionContext,
) => {
  await authority(deps, actor)
  return getToolGroupEvaluationManifest()
}

export const getToolGroupEvaluationResult = async (deps: ToolGroupEvaluationDeps,
  actor: AuthorizedActionContext, trialId: string) => {
  // Normal request authentication refreshes membership; readback also checks the original human and team.
  await authority(deps, actor)
  return toolGroupEvaluationRecord(await readToolGroupEvaluation(deps.prisma, toolGroupEvaluationScope(actor), trialId))
}

/** Legacy claims are immutable readback. A new experiment requires a new admitted campaign. */
export const runToolGroupEvaluation = async (deps: ToolGroupEvaluationDeps,
  actor: AuthorizedActionContext, received: unknown) => {
  const selector = ToolGroupEvaluationSelectorSchema.parse(received)
  const admitted = await authority(deps, actor)
  const existing = await deps.prisma.toolGroupEvaluationTrial.findFirst({ where: {
    organizationId: admitted.scope.organizationId, teamId: admitted.scope.teamId, trialId: selector.trialId,
  } })
  if (!existing) throw new ToolGroupEvaluationError('CAMPAIGN_REQUIRED', 'Create an evaluation campaign for new work.', 409)
  const owned = await readToolGroupEvaluation(deps.prisma, admitted.scope, selector.trialId)
  if (owned.bankHash !== selector.bankHash || owned.caseId !== selector.caseId || owned.variantId !== selector.variantId
    || owned.modelPreset !== selector.modelPreset || owned.repeat !== selector.repeat) {
    throw new ToolGroupEvaluationError('EVALUATION_SELECTOR_CONFLICT', 'The stable trial identity names a different selector.', 409)
  }
  return toolGroupEvaluationRecord(owned)
}
