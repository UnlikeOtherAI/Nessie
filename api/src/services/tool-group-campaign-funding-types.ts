import type { RunBillingOrigin, ToolGroupEvaluationCampaign } from '@prisma/client'
import type { AuthorizedActionContext, ToolGroupEvaluationSelector } from '@nessie/schemas'
import type { toolGroupEvaluationScope } from './tool-group-evaluation-authority.js'

/** A canonical policy reference and original execution tuple, never a local balance or cost estimate. */
export type CampaignPolicyReceipt = {
  product: 'nessie'; organizationId: string; teamId: string
  runId: string; bornAt: string; ownerSubject: string; budgetRunId: string
  rootBornAt: string; rootOwnerSubject: string
  limitCredits: string; policyId: string; policyVersion: number
  rootLimitCredits: string; rootPolicyId: string; rootPolicyVersion: number
}
export type CampaignFundingContext = {
  campaign: ToolGroupEvaluationCampaign
  scope: ReturnType<typeof toolGroupEvaluationScope>
  origin: RunBillingOrigin
  root: RunBillingOrigin
  rootCampaign: ToolGroupEvaluationCampaign
  selectors: ToolGroupEvaluationSelector[]
  actor: AuthorizedActionContext
  stage: 'prepare' | 'attempt' | 'turn'
  attemptId?: string
  trialId?: string
  turn?: { requestId: string; service: string; model: string; maxOutputTokens: number }
  policyReceipt: CampaignPolicyReceipt | null
}
