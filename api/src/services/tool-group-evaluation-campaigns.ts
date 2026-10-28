import { checkBudget } from '@nessie/runtime'
import { assertAgentModelSelection } from '@nessie/team-admin'
import { ToolGroupEvaluationCampaignCreateSchema, ToolGroupEvaluationCampaignTrialSchema,
  ToolGroupEvaluationCampaignListQuerySchema,
  ToolGroupEvaluationSelectorSchema, type AuthorizedActionContext, type ToolGroupEvaluationLineage } from '@nessie/schemas'
import type { ToolGroupEvaluationDeps } from './tool-group-evaluation.js'
import { requireToolGroupEvaluationAuthority, ToolGroupEvaluationError,
  type toolGroupEvaluationScope } from './tool-group-evaluation-authority.js'
import { evaluationSuite, evaluationSuites, assertPinnedEvaluationSuite } from './tool-group-evaluation-suites.js'
import { executeClaimedToolGroupEvaluation } from './tool-group-evaluation-execution.js'
import { createEvaluationCampaign, readEvaluationCampaign, campaignRecord, attemptRecord,
  listEvaluationCampaigns,
  claimEvaluationAttempt, readEvaluationAttempt, writeEvaluationAttempt } from './tool-group-evaluation-campaign-store.js'
import { resolveRuntimeSourceRevision } from '../lib/runtime-source-revision.js'

const authority = (deps: ToolGroupEvaluationDeps, actor: AuthorizedActionContext, spend = false) =>
  requireToolGroupEvaluationAuthority({ ...deps, actor, baseUrl: deps.config.baseUrl, spend })
const spendReady = (deps: ToolGroupEvaluationDeps, scope: ReturnType<typeof toolGroupEvaluationScope>,
  lineage: ToolGroupEvaluationLineage) => {
  if (!resolveRuntimeSourceRevision({ NESSIE_SOURCE_REVISION: deps.sourceRevision ?? undefined })) {
    throw new ToolGroupEvaluationError('EVALUATION_SOURCE_REVISION_UNAVAILABLE',
      'The active runtime revision could not be verified.', 503)
  }
  if (!deps.assertCampaignSpendReady) throw new ToolGroupEvaluationError('EVALUATION_SPEND_READINESS_UNAVAILABLE',
    'Evaluation expenditure could not be verified.', 503)
  return deps.assertCampaignSpendReady(scope, lineage)
}
const checkCampaignBudget = async (deps: ToolGroupEvaluationDeps, actor: AuthorizedActionContext) => {
  const result = await (deps.budget ?? checkBudget)(deps.prisma, actor.tenant, { isHuman: true })
  if (result.action === 'block') throw new ToolGroupEvaluationError('EVALUATION_BUDGET_BLOCKED', result.reason, 402)
}
export const listToolGroupEvaluationSuites = async (deps: ToolGroupEvaluationDeps, actor: AuthorizedActionContext) => {
  await authority(deps, actor)
  return evaluationSuites(deps).map(row => row.manifest)
}
export const getToolGroupEvaluationCampaign = async (deps: ToolGroupEvaluationDeps,
  actor: AuthorizedActionContext, campaignId: string) => {
  const admitted = await authority(deps, actor)
  return campaignRecord(await readEvaluationCampaign(deps.prisma, admitted.scope, campaignId))
}
export const listToolGroupEvaluationCampaigns = async (deps: ToolGroupEvaluationDeps,
  actor: AuthorizedActionContext, received: unknown = {}) => {
  const query = ToolGroupEvaluationCampaignListQuerySchema.parse(received)
  const admitted = await authority(deps, actor)
  return listEvaluationCampaigns(deps.prisma, admitted.scope, query)
}
export const createToolGroupEvaluationCampaign = async (deps: ToolGroupEvaluationDeps,
  actor: AuthorizedActionContext, received: unknown) => {
  const body = ToolGroupEvaluationCampaignCreateSchema.parse(received)
  const admitted = await authority(deps, actor, true)
  const suite = evaluationSuite(deps, body.suiteId)
  const plannedSelectors = body.trialIds.map(id => {
    const selector = suite.manifest.trials.find(row => row.trialId === id)
    if (!selector) throw new ToolGroupEvaluationError('EVALUATION_SELECTOR_INVALID', 'Choose a trial from the selected suite.', 400)
    suite.validate(selector)
    return selector
  })
  for (const preset of new Set(plannedSelectors.map(row => row.modelPreset))) {
    const profile = suite.validate(plannedSelectors.find(row => row.modelPreset === preset)!).profile
    await (deps.validateModel ?? assertAgentModelSelection)(deps.prisma, { config: deps.config,
      organizationId: admitted.scope.organizationId, teamId: admitted.scope.teamId,
      actingUserId: admitted.scope.createdByUserId, provider: profile.serviceId, model: profile.modelName,
      requestHeaders: admitted.headers })
  }
  await checkCampaignBudget(deps, actor)
  await spendReady(deps, admitted.scope, body.lineage)
  return campaignRecord(await createEvaluationCampaign(deps.prisma, admitted.scope, { manifest: suite.manifest,
    plannedSelectors, lineage: body.lineage, sourceRevision: deps.sourceRevision ?? null }))
}
export const getToolGroupEvaluationAttempt = async (deps: ToolGroupEvaluationDeps,
  actor: AuthorizedActionContext, campaignId: string, trialId: string) => {
  const admitted = await authority(deps, actor)
  await readEvaluationCampaign(deps.prisma, admitted.scope, campaignId)
  return attemptRecord(await readEvaluationAttempt(deps.prisma, admitted.scope, campaignId, trialId))
}
export const runToolGroupEvaluationCampaignTrial = async (deps: ToolGroupEvaluationDeps,
  actor: AuthorizedActionContext, campaignId: string, received: unknown) => {
  const { trialId } = ToolGroupEvaluationCampaignTrialSchema.parse(received)
  const admitted = await authority(deps, actor)
  const campaign = await readEvaluationCampaign(deps.prisma, admitted.scope, campaignId)
  // Receipt readback must survive later budget/model changes, suite upgrades and response loss.
  const existing = await deps.prisma.toolGroupEvaluationAttempt.findFirst({ where: {
    campaignId, trialId, organizationId: admitted.scope.organizationId,
    teamId: admitted.scope.teamId, createdByUserId: admitted.scope.createdByUserId,
  } })
  if (existing) return attemptRecord(existing)
  const suite = evaluationSuite(deps, campaign.suiteId)
  assertPinnedEvaluationSuite(campaign.manifest, suite.manifest)
  if (campaign.sourceRevision !== (deps.sourceRevision ?? null)) {
    throw new ToolGroupEvaluationError('EVALUATION_CAMPAIGN_REVISION_CHANGED', 'Create a campaign for the active runtime revision.', 409)
  }
  const selector = ToolGroupEvaluationSelectorSchema.array().parse(campaign.plannedSelectors)
    .find(row => row.trialId === trialId)
  if (!selector) throw new ToolGroupEvaluationError('EVALUATION_SELECTOR_INVALID', 'This trial is outside the admitted plan.', 400)
  const trial = suite.validate(selector)
  const spending = await authority(deps, actor, true)
  await (deps.validateModel ?? assertAgentModelSelection)(deps.prisma, { config: deps.config,
    organizationId: admitted.scope.organizationId, teamId: admitted.scope.teamId,
    actingUserId: admitted.scope.createdByUserId, provider: trial.profile.serviceId, model: trial.profile.modelName,
    requestHeaders: spending.headers })
  await checkCampaignBudget(deps, actor)
  const lineage = campaignRecord(campaign).lineage
  await spendReady(deps, admitted.scope, lineage)
  const claim = await claimEvaluationAttempt(deps.prisma, admitted.scope, campaign, selector,
    deps.sourceRevision ?? null)
  if (!claim.claimed) return attemptRecord(claim.row)
  await executeClaimedToolGroupEvaluation(deps, actor, { selector, trial, executionId: claim.row.id,
    campaignId, scope: admitted.scope, settings: suite.manifest.settings, evaluate: deps.evaluate ?? suite.evaluate,
    persist: data => writeEvaluationAttempt(deps.prisma, claim.row, data),
    beforeDispatch: () => spendReady(deps, admitted.scope, lineage),
  })
  return attemptRecord(await readEvaluationAttempt(deps.prisma, admitted.scope, campaignId, trialId))
}
