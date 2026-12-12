import {
  AGENT_EFFORTS,
  AGENT_MODEL_TIERS,
  isEffortAbove,
  DEFAULT_AGENT_EFFORT,
  MODEL_RESIDENCIES,
  MODEL_TIER_CREDITS_PER_USD_MAX,
  MODEL_TIER_CREDITS_PER_USD_MIN,
  MODEL_TIER_REFERENCE_CREDITS_DEFAULT,
  MODEL_TIER_REFERENCE_CREDITS_MAX,
  MODEL_TIER_REFERENCE_CREDITS_MIN,
  type AgentEffort,
  type AgentModelTier,
  type ModelResidency,
  type ModelTierPlan,
} from '@nessie/schemas'

/**
 * The installation's plan as Super users › AI models edits it: for each
 * place, six tiers that each have a model, a Standard and maybe a Deep
 * thinking, or are not offered; and the two numbers a credit estimate is stated in, kept as typed
 * so a half-typed figure is a field to finish rather than a value that jumps.
 *
 * Pure, so what a draft saves and when it may be saved are tested without
 * React.
 */

export type ModelPair = { model: string; provider: string }

/**
 * One tier of one place: the model that answers, or none; the effort it runs
 * at (its Standard thinking); and the effort a person may raise it to (its
 * Deep thinking), or null when Deep is not offered.
 */
export type TierDraft = { deepEffort: AgentEffort | null; effort: AgentEffort; pair: ModelPair | null }

/** The efforts Deep may be on a tier whose Standard is `effort`: every one above it. */
export const deepChoices = (effort: AgentEffort): AgentEffort[] =>
  AGENT_EFFORTS.filter((candidate) => isEffortAbove(candidate, effort))

/**
 * A tier's Standard moved. Deep stays above it: moved to or past Deep, Deep
 * becomes one step above the new Standard, or not offered at the top.
 */
export const withStandard = (draft: TierDraft, effort: AgentEffort): TierDraft => {
  if (draft.deepEffort === null || isEffortAbove(draft.deepEffort, effort)) return { ...draft, effort }
  return { ...draft, deepEffort: deepChoices(effort)[0] ?? null, effort }
}

/** A residency's six tiers, in the ladder's order. */
export type LadderDraft = readonly TierDraft[]

export type PlanDraft = {
  /** Blank means this installation does not charge credits: no estimates anywhere. */
  creditsPerUsd: string
  ladders: Record<ModelResidency, LadderDraft>
  referenceCredits: string
}

export type PlanDraftProblem = 'rate' | 'reference'

export const samePair = (left: ModelPair | null, right: ModelPair | null): boolean =>
  left === right || (left !== null && right !== null && left.provider === right.provider && left.model === right.model)

const WHOLE_NUMBER = /^\d{1,8}$/

/** A typed whole number, or null when the field does not hold one. */
const wholeNumber = (typed: string): number | null => {
  const trimmed = typed.trim()
  return WHOLE_NUMBER.test(trimmed) ? Number(trimmed) : null
}

const within = (value: number | null, min: number, max: number): value is number =>
  value !== null && value >= min && value <= max

const ladderFrom = (plan: ModelTierPlan, residency: ModelResidency): LadderDraft =>
  AGENT_MODEL_TIERS.map((tier) => {
    const assignment = plan.ladders[residency].find((candidate) => candidate.tier === tier)
    return assignment
      ? {
        deepEffort: assignment.deepEffort ?? null,
        effort: assignment.effort,
        pair: { model: assignment.model, provider: assignment.provider },
      }
      : { deepEffort: null, effort: DEFAULT_AGENT_EFFORT, pair: null }
  })

export const draftFromPlan = (plan: ModelTierPlan): PlanDraft => ({
  creditsPerUsd: plan.creditsPerUsd?.toString() ?? '',
  ladders: {
    eu: ladderFrom(plan, 'eu'),
    global: ladderFrom(plan, 'global'),
    us: ladderFrom(plan, 'us'),
  },
  referenceCredits: String(plan.referenceCredits),
})

/** Which of the two numbers cannot be saved as typed, or null. */
export const planDraftProblem = (draft: PlanDraft): PlanDraftProblem | null => {
  const reference = wholeNumber(draft.referenceCredits)
  if (!within(reference, MODEL_TIER_REFERENCE_CREDITS_MIN, MODEL_TIER_REFERENCE_CREDITS_MAX)) return 'reference'
  return draft.creditsPerUsd.trim()
    && !within(wholeNumber(draft.creditsPerUsd), MODEL_TIER_CREDITS_PER_USD_MIN, MODEL_TIER_CREDITS_PER_USD_MAX)
    ? 'rate' : null
}

const ladderOf = (draft: PlanDraft, residency: ModelResidency): ModelTierPlan['ladders'][ModelResidency] =>
  draft.ladders[residency].flatMap((tier, index) => {
    const name = AGENT_MODEL_TIERS[index]
    return tier.pair && name
      ? [{
        ...(tier.deepEffort ? { deepEffort: tier.deepEffort } : {}),
        effort: tier.effort,
        model: tier.pair.model,
        provider: tier.pair.provider,
        tier: name,
      }]
      : []
  })

/** The plan a valid draft means. Only a tier with a model is on a ladder. */
export const planFromDraft = (draft: PlanDraft): ModelTierPlan => ({
  creditsPerUsd: draft.creditsPerUsd.trim() ? wholeNumber(draft.creditsPerUsd) : null,
  ladders: { eu: ladderOf(draft, 'eu'), global: ladderOf(draft, 'global'), us: ladderOf(draft, 'us') },
  referenceCredits: wholeNumber(draft.referenceCredits) ?? MODEL_TIER_REFERENCE_CREDITS_DEFAULT,
})

/** Whether two drafts would save the same plan. */
export const samePlanDraft = (left: PlanDraft, right: PlanDraft): boolean =>
  JSON.stringify(planFromDraft(left)) === JSON.stringify(planFromDraft(right))

/** A draft with one tier of one residency replaced. */
export const withTier = (
  draft: PlanDraft,
  residency: ModelResidency,
  tier: AgentModelTier,
  next: TierDraft,
): PlanDraft => ({
  ...draft,
  ladders: {
    ...draft.ladders,
    [residency]: draft.ladders[residency].map((entry, index) => AGENT_MODEL_TIERS[index] === tier ? next : entry),
  },
})

/** How many tiers each residency offers, for the tab strip. */
export const assignedCounts = (draft: PlanDraft): Record<ModelResidency, number> =>
  Object.fromEntries(MODEL_RESIDENCIES.map((residency) => [
    residency,
    draft.ladders[residency].filter((tier) => tier.pair !== null).length,
  ])) as Record<ModelResidency, number>
