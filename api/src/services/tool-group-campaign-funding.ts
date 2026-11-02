import { randomUUID } from 'node:crypto'
import { Prisma } from '@prisma/client'
import { createNativeBudgetClientFromEnv } from '@nessie/runtime'
import { RunCreditBudgetIntentSchema, ToolGroupEvaluationSelectorSchema, canonicalExecutorJson,
  type AuthorizedActionContext } from '@nessie/schemas'
import type { BillingCreditBudgetListV1, BillingCreditBudgetV1 } from '@unlikeotherai/billing-statement-protocol'
import { parseBillingCreditBudgetsV1 } from './uoa-billing-protocol.js'
import type { ToolGroupEvaluationDeps } from './tool-group-evaluation.js'
import { readEvaluationCampaign, campaignRecord } from './tool-group-evaluation-campaign-store.js'
import { requireToolGroupEvaluationAuthority, ToolGroupEvaluationError,
  type toolGroupEvaluationScope } from './tool-group-evaluation-authority.js'
import { evaluationJson } from './tool-group-evaluation-store.js'
import { resolveRuntimeSourceRevision } from '../lib/runtime-source-revision.js'
import { assertCampaignFundingExposure, isCampaignExposureHold, hasPairedScriptedExposureAuthority } from './tool-group-campaign-exposure.js'
import type { CampaignFundingContext, CampaignPolicyReceipt } from './tool-group-campaign-funding-types.js'

const fail = (code: string, message: string, status = 409): never => {
  throw new ToolGroupEvaluationError(code, message, status)
}
export const requireCampaignRevision = (deps: ToolGroupEvaluationDeps): void => {
  if (!resolveRuntimeSourceRevision({ NESSIE_SOURCE_REVISION: deps.sourceRevision ?? undefined })) {
    fail('EVALUATION_SOURCE_REVISION_UNAVAILABLE', 'The active runtime revision could not be verified.', 503)
  }
}
export const campaignFundingContext = async (deps: ToolGroupEvaluationDeps, actor: AuthorizedActionContext,
  scope: ReturnType<typeof toolGroupEvaluationScope>, campaignId: string,
  extra: Pick<CampaignFundingContext, 'stage' | 'attemptId' | 'trialId' | 'turn'>): Promise<CampaignFundingContext> => {
  const campaign = await readEvaluationCampaign(deps.prisma, scope, campaignId)
  const origin = await deps.prisma.runBillingOrigin.findUnique({ where: { runId: campaignId } })
  const root = origin && await deps.prisma.runBillingOrigin.findUnique({ where: { runId: origin.budgetRunId } })
  const matches = (row: NonNullable<typeof origin>) => row.organizationId === scope.organizationId
    && row.teamId === scope.teamId && row.projectId === null && row.ownerSubject === scope.identity.subject
    && row.uoaOrgId === scope.identity.organizationId && row.uoaTeamId === scope.identity.teamId
  if (!origin || !root || !matches(origin) || !matches(root) || root.budgetRunId !== root.runId
    || origin.admittedAt.getTime() !== campaign.createdAt.getTime()) {
    return fail('EVALUATION_FUNDING_ORIGIN_REQUIRED', 'The campaign lacks compatible immutable funding proof.')
  }
  if (!RunCreditBudgetIntentSchema.safeParse(campaign.creditBudgetIntent).success) {
    return fail('EVALUATION_FINITE_CAP_REQUIRED', 'Create a campaign with an explicit finite credit cap.')
  }
  const rootCampaign = root.runId === campaign.id ? campaign
    : await readEvaluationCampaign(deps.prisma, scope, root.runId)
  if (root.runId !== campaign.id && rootCampaign.fundingState !== 'ready') {
    return fail('EVALUATION_FUNDING_ROOT_HELD', 'The original campaign funding scope is not ready.', 402)
  }
  return { campaign, origin, root, rootCampaign, actor, scope, ...extra,
    selectors: ToolGroupEvaluationSelectorSchema.array().parse(campaign.plannedSelectors),
    policyReceipt: campaign.fundingReceipt as unknown as CampaignPolicyReceipt | null }
}
const creditLimit = (context: CampaignFundingContext) =>
  RunCreditBudgetIntentSchema.parse(context.campaign.creditBudgetIntent).limitCredits
const sameCredits = (left: string | null, right: string) => left !== null
  && new Prisma.Decimal(left).equals(new Prisma.Decimal(right))
const canonicalList = (value: unknown, context: CampaignFundingContext): BillingCreditBudgetListV1 => {
  const list = parseBillingCreditBudgetsV1(value)
  if (!list || list.product !== 'nessie' || list.organization_id !== context.origin.uoaOrgId
    || list.team_id !== context.origin.uoaTeamId) {
    return fail('EVALUATION_FUNDING_RESPONSE_INVALID', 'The canonical credit policy has a different scope.', 503)
  }
  return list
}
const exactPolicy = (list: BillingCreditBudgetListV1,
  context: CampaignFundingContext): BillingCreditBudgetV1 | null => {
  const policies = list.budgets.filter(row => row.scope_type === 'run' && row.scope_id === context.campaign.id)
  if (policies.length > 1) return fail('EVALUATION_FUNDING_POLICY_CONFLICT', 'The campaign has ambiguous credit policies.')
  const policy = policies[0]
  if (!policy) return null
  if (policy.period !== 'per_run' || policy.mode !== 'enforce' || !sameCredits(policy.limit_credits, creditLimit(context))
    || !policy.block_humans_when_over || policy.degrade_model !== null || policy.degrade_provider !== null
    || policy.warn_threshold_percent !== 80) {
    return fail('EVALUATION_FUNDING_POLICY_CONFLICT', 'The campaign has a different canonical credit policy.')
  }
  return policy
}
const rootContext = (context: CampaignFundingContext): CampaignFundingContext => ({ ...context,
  campaign: context.rootCampaign, origin: context.root,
  policyReceipt: context.rootCampaign.fundingReceipt as unknown as CampaignPolicyReceipt | null,
})
const rootPolicy = (list: BillingCreditBudgetListV1, context: CampaignFundingContext,
  policy: BillingCreditBudgetV1) => {
  if (context.origin.runId === context.root.runId) return policy
  const original = exactPolicy(list, rootContext(context))
  const saved = context.rootCampaign.fundingReceipt as unknown as CampaignPolicyReceipt | null
  if (!original || !saved || original.policy_id !== saved.policyId || original.version !== saved.policyVersion) {
    return fail('EVALUATION_FUNDING_ROOT_CHANGED', 'The exact original root policy is unavailable or changed.')
  }
  return original
}
const receipt = (context: CampaignFundingContext, policy: BillingCreditBudgetV1,
  original: BillingCreditBudgetV1): CampaignPolicyReceipt => ({
  product: 'nessie', organizationId: context.origin.uoaOrgId, teamId: context.origin.uoaTeamId,
  runId: context.origin.runId, bornAt: context.origin.admittedAt.toISOString(),
  ownerSubject: context.origin.ownerSubject,
  budgetRunId: context.root.runId, rootBornAt: context.root.admittedAt.toISOString(),
  rootOwnerSubject: context.root.ownerSubject, limitCredits: creditLimit(context),
  policyId: policy.policy_id, policyVersion: policy.version,
  rootLimitCredits: RunCreditBudgetIntentSchema.parse(context.rootCampaign.creditBudgetIntent).limitCredits,
  rootPolicyId: original.policy_id, rootPolicyVersion: original.version,
})
const assertReceipt = (context: CampaignFundingContext, value: CampaignPolicyReceipt): CampaignPolicyReceipt => {
  const currentPolicy = { policy_id: value.policyId, version: value.policyVersion } as BillingCreditBudgetV1
  const expected = receipt(context, currentPolicy,
    { policy_id: value.rootPolicyId, version: value.rootPolicyVersion } as BillingCreditBudgetV1)
  if (!/^[A-Za-z0-9_-]{1,256}$/.test(value.policyId) || !/^[A-Za-z0-9_-]{1,256}$/.test(value.rootPolicyId)
    || !Number.isInteger(value.policyVersion) || value.policyVersion < 1
    || !Number.isInteger(value.rootPolicyVersion) || value.rootPolicyVersion < 1
    || Object.entries(expected).some(([key, target]) => value[key as keyof CampaignPolicyReceipt] !== target)) {
    return fail('EVALUATION_FUNDING_RECEIPT_INVALID', 'The canonical admission receipt has a different execution tuple.', 503)
  }
  return expected
}
const nativeClient = (deps: ToolGroupEvaluationDeps) => {
  let client: NonNullable<ToolGroupEvaluationDeps['campaignBudgetClient']> | null
  try { client = deps.campaignBudgetClient ?? createNativeBudgetClientFromEnv() } catch {
    return fail('EVALUATION_FUNDING_AUTHORITY_UNAVAILABLE', 'Canonical native credit authority is unavailable.', 503)
  }
  if (!client) return fail('EVALUATION_FUNDING_AUTHORITY_UNAVAILABLE', 'Canonical native credit authority is unavailable.', 503)
  return client
}
const identity = (context: CampaignFundingContext) => ({ ...context.scope.identity,
  organizationId: context.origin.uoaOrgId, teamId: context.origin.uoaTeamId,
  tokenVersion: context.scope.identity.tokenVersion! })
const readPolicies = async (deps: ToolGroupEvaluationDeps, context: CampaignFundingContext,
  client = nativeClient(deps)) => {
  try { return canonicalList(await client.list(identity(context)), context) } catch (error) {
    if (error instanceof ToolGroupEvaluationError) throw error
    return fail('EVALUATION_FUNDING_AUTHORITY_UNAVAILABLE', 'Canonical native credit authority is unavailable.', 503)
  }
}
/** The installed project-free dispatch contract rejects any active enforce/degrade project cap in this team. */
const assertCampaignExposure = async (deps: ToolGroupEvaluationDeps, context: CampaignFundingContext) => {
  // This inventory is diagnostic only. Its absence or evidence_complete flag never supplies exposure authority.
  const inventory = await readPolicies(deps, context).catch(() => null)
  if (inventory?.budgets.some(row => row.scope_type === 'project' && ['enforce', 'degrade'].includes(row.mode))) {
    return fail('EVALUATION_PROJECT_FREE_ADMISSION_UNSUPPORTED',
      'This project-free campaign is unsupported while the selected team has an enforced project cap.')
  }
  await assertCampaignFundingExposure(deps, context)
}
const retainExposureHold = async (deps: ToolGroupEvaluationDeps, context: CampaignFundingContext,
  error: ToolGroupEvaluationError) => {
  await deps.prisma.toolGroupEvaluationCampaign.updateMany({ where: { id: context.campaign.id,
    organizationId: context.scope.organizationId, teamId: context.scope.teamId,
    createdByUserId: context.scope.createdByUserId, fundingPreparationId: context.campaign.fundingPreparationId },
  data: { fundingState: 'held', fundingFailureCode: error.code } })
}
const prepareCanonicalPolicy = async (deps: ToolGroupEvaluationDeps,
  context: CampaignFundingContext): Promise<CampaignPolicyReceipt> => {
  const client = nativeClient(deps), currentIdentity = identity(context)
  const registrations = context.origin.runId === context.root.runId ? [context.origin] : [context.root, context.origin]
  for (const origin of registrations) {
    await client.register(currentIdentity, { product: 'nessie', organization_id: origin.uoaOrgId,
      team_id: origin.uoaTeamId, scope_type: 'run', scope_id: origin.runId,
      created_at: origin.admittedAt.toISOString(), owner_sub: origin.ownerSubject })
  }
  let list = await readPolicies(deps, context, client)
  let policy = exactPolicy(list, context)
  if (!policy) {
    // null is canonical create-if-absent. A concurrent existing policy causes a version conflict, never overwrite.
    try { await client.put(currentIdentity, { product: 'nessie', organization_id: context.origin.uoaOrgId,
      team_id: context.origin.uoaTeamId, scope_type: 'run', scope_id: context.campaign.id,
      period: 'per_run', mode: 'enforce', limit_credits: creditLimit(context), warn_threshold_percent: 80,
      block_humans_when_over: true, degrade_model: null, degrade_provider: null, expected_version: null })
    } catch (error) {
      // A 409 race must never overwrite the competing policy. Read only to classify a confirmed conflict.
      const after = await readPolicies(deps, context, client).catch(() => null)
      if (after) exactPolicy(after, context)
      throw error
    }
    list = await readPolicies(deps, context, client)
    policy = exactPolicy(list, context)
  }
  if (!policy) return fail('EVALUATION_FUNDING_POLICY_UNCONFIRMED', 'The exact finite credit policy was not confirmed.', 503)
  return receipt(context, policy, rootPolicy(list, context, policy))
}

/** Preparation is repeatable on the same real campaign. Its cap, owner, birth and plan never change. */
export const prepareToolGroupEvaluationCampaign = async (deps: ToolGroupEvaluationDeps,
  actor: AuthorizedActionContext, campaignId: string) => {
  requireCampaignRevision(deps)
  const admitted = await requireToolGroupEvaluationAuthority({ ...deps, actor, baseUrl: deps.config.baseUrl })
  const context = await campaignFundingContext(deps, actor, admitted.scope, campaignId, { stage: 'prepare' })
  const preparationId = randomUUID()
  const claimed = await deps.prisma.toolGroupEvaluationCampaign.updateMany({ where: { id: campaignId,
    organizationId: admitted.scope.organizationId, teamId: admitted.scope.teamId,
    createdByUserId: admitted.scope.createdByUserId }, data: {
    fundingState: 'preparing', fundingPreparationId: preparationId, fundingFailureCode: null,
  } })
  if (claimed.count !== 1) return fail('EVALUATION_NOT_FOUND', 'This campaign is unavailable in your selected team.', 404)
  try {
    await assertCampaignExposure(deps, context)
    const result = assertReceipt(context, await (deps.prepareCampaignFunding
      ? deps.prepareCampaignFunding(context) : prepareCanonicalPolicy(deps, context)))
    await deps.prisma.toolGroupEvaluationCampaign.updateMany({ where: { id: campaignId,
      fundingPreparationId: preparationId }, data: {
      fundingState: 'ready', fundingReceipt: evaluationJson(result), fundingFailureCode: null,
    } })
  } catch (error) {
    await deps.prisma.toolGroupEvaluationCampaign.updateMany({ where: { id: campaignId,
      fundingPreparationId: preparationId }, data: { fundingState: isCampaignExposureHold(error)
        || error instanceof ToolGroupEvaluationError && ['EVALUATION_FUNDING_POLICY_CONFLICT',
          'EVALUATION_FUNDING_ROOT_CHANGED'].includes(error.code) ? 'held' : 'unknown',
      fundingFailureCode: error instanceof ToolGroupEvaluationError ? error.code : 'EVALUATION_FUNDING_UNCONFIRMED' } })
  }
  return campaignRecord(await readEvaluationCampaign(deps.prisma, admitted.scope, campaignId),
    hasPairedScriptedExposureAuthority(deps))
}

/** Canonical policy data covers every applicable funding scope; local rows never settle old obligations. */
export const assertToolGroupCampaignSpendReady = async (deps: ToolGroupEvaluationDeps,
  context: CampaignFundingContext): Promise<CampaignPolicyReceipt> => {
  requireCampaignRevision(deps)
  try { await assertCampaignExposure(deps, context) } catch (error) {
    if (isCampaignExposureHold(error)) await retainExposureHold(deps, context, error)
    throw error
  }
  if (context.campaign.fundingState !== 'ready' || !context.policyReceipt) {
    return fail('EVALUATION_FUNDING_HELD', 'The campaign credit policy is not ready.', 402)
  }
  if (deps.assertCampaignSpendReady) return assertReceipt(context, await deps.assertCampaignSpendReady(context))
  const list = await readPolicies(deps, context)
  const policy = exactPolicy(list, context)
  if (!policy) return fail('EVALUATION_FUNDING_POLICY_UNCONFIRMED', 'The finite campaign credit policy is unavailable.', 503)
  const current = receipt(context, policy, rootPolicy(list, context, policy))
  if (canonicalExecutorJson(current) !== canonicalExecutorJson(assertReceipt(context, context.policyReceipt))) {
    return fail('EVALUATION_FUNDING_POLICY_CHANGED', 'Prepare the campaign again to verify its current policy.')
  }
  const applicable = list.budgets.filter(row => ['enforce', 'degrade'].includes(row.mode) && row.limit_credits !== null && (
    row.scope_type === 'organization' && row.scope_id === context.origin.uoaOrgId
    || row.scope_type === 'team' && row.scope_id === context.origin.uoaTeamId
    || row.scope_type === 'run' && [context.origin.runId, context.root.runId].includes(row.scope_id)))
  for (const budget of applicable) {
    if (!budget.evidence_complete || budget.remaining_credits === null) {
      return fail('EVALUATION_FUNDING_EXPOSURE_UNKNOWN', 'Canonical funding exposure remains unresolved.', 402)
    }
    if (new Prisma.Decimal(budget.remaining_credits).lessThanOrEqualTo(0)) {
      return fail('EVALUATION_BUDGET_BLOCKED', 'The applicable canonical credit cap is exhausted.', 402)
    }
  }
  // Generic paid admission alone does not prove complete funding exposure; the independent gate above is required.
  return current
}
