import { createHash } from 'node:crypto'
import { createInferenceService } from '@nessie/runtime'
import { canonicalExecutorJson } from '@nessie/schemas'
import type { CampaignFundingContext } from './tool-group-campaign-funding-types.js'
import type { ToolGroupEvaluationDeps } from './tool-group-evaluation.js'
import { ToolGroupEvaluationError } from './tool-group-evaluation-authority.js'

/** No positive production authority exists in the installed canonical protocol. */
export type ScriptedCampaignExposureAuthority = {
  kind: 'SCRIPTED'
  inference: typeof createInferenceService
  budgetClient: NonNullable<ToolGroupEvaluationDeps['campaignBudgetClient']>
  check: (context: Readonly<CampaignFundingContext>) => Promise<{
    kind: 'SCRIPTED'; fundingScope: 'SCRIPTED'; requiredAtomicFence: 'SCRIPTED'
    outcome: 'complete' | 'bounded'; contextHash: string
  }>
}

/** All financial identity, plan, policy and physical request bindings are explicit in the simulation. */
export const scriptedCampaignExposureContextHash = (context: CampaignFundingContext): string =>
  createHash('sha256').update(canonicalExecutorJson({
    campaignId: context.campaign.id, bornAt: context.campaign.createdAt.toISOString(),
    organizationId: context.origin.uoaOrgId, teamId: context.origin.uoaTeamId, projectId: context.origin.projectId,
    ownerSubject: context.origin.ownerSubject, rootId: context.root.runId,
    rootBornAt: context.root.admittedAt.toISOString(), rootOwnerSubject: context.root.ownerSubject,
    manifest: context.campaign.manifest, selectors: context.selectors, sourceRevision: context.campaign.sourceRevision,
    creditBudgetIntent: context.campaign.creditBudgetIntent, policyReceipt: context.policyReceipt,
    stage: context.stage, attemptId: context.attemptId ?? null, trialId: context.trialId ?? null,
    turn: context.turn ?? null,
  })).digest('hex')

export const campaignExposureUnavailable = () => new ToolGroupEvaluationError(
  'EVALUATION_EXPOSURE_AUTHORITY_UNAVAILABLE',
  'Canonical funding exposure cannot be independently proved for this campaign.', 409)

export const hasPairedScriptedExposureAuthority = (deps: ToolGroupEvaluationDeps): boolean => {
  const authority = deps.scriptedCampaignExposureAuthority
  return Boolean(authority?.kind === 'SCRIPTED' && deps.createInference
    && deps.createInference !== createInferenceService && authority.inference === deps.createInference
    && deps.campaignBudgetClient && authority.budgetClient === deps.campaignBudgetClient)
}

/** A policy inventory, new root cap or generic PAYG authorization is not a complete exposure proof. */
export const assertCampaignFundingExposure = async (deps: ToolGroupEvaluationDeps,
  context: CampaignFundingContext): Promise<void> => {
  const authority = deps.scriptedCampaignExposureAuthority
  // Explicit synthetic fixtures are paired with their injected adapter. Production cannot opt in through env or HTTP.
  if (!authority || !hasPairedScriptedExposureAuthority(deps)) {
    throw campaignExposureUnavailable()
  }
  const expectedHash = scriptedCampaignExposureContextHash(context)
  let result: Awaited<ReturnType<ScriptedCampaignExposureAuthority['check']>>
  try { result = await authority.check(Object.freeze(structuredClone(context))) } catch {
    throw campaignExposureUnavailable()
  }
  if (!result || typeof result !== 'object' || result.kind !== 'SCRIPTED' || result.fundingScope !== 'SCRIPTED' || result.requiredAtomicFence !== 'SCRIPTED'
    || !['complete', 'bounded'].includes(result.outcome)
    || result.contextHash !== expectedHash) {
    throw new ToolGroupEvaluationError('EVALUATION_EXPOSURE_CONTEXT_UNPROVEN',
      'The scripted funding exposure decision does not match this exact execution.', 409)
  }
}

export const isCampaignExposureHold = (error: unknown): error is ToolGroupEvaluationError =>
  error instanceof ToolGroupEvaluationError && [
    'EVALUATION_EXPOSURE_AUTHORITY_UNAVAILABLE', 'EVALUATION_EXPOSURE_CONTEXT_UNPROVEN',
    'EVALUATION_PROJECT_FREE_ADMISSION_UNSUPPORTED',
  ].includes(error.code)
