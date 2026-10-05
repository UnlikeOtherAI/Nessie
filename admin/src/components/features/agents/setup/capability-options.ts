import type { EffectiveModelTier, ModelTierEstimate } from '../../../../facades/inference-models/model-tiers'
import type { AgentModelOption } from '../../../../lib/api-client'
import { modelOptionSource } from '../designer/model-options'

/**
 * Simple setup's "How capable should it be?": the levels in force, as the
 * choices a person may actually make here
 * (docs/plans/2026-10-05-agent-setup-modes.md → "The level cards").
 *
 * Pure, so what is offered, what is selected and how an estimate reads are
 * tested without React.
 */

export type CapabilityOption = {
  /** The picker's own option for the level's model: what choosing the card selects. */
  option: AgentModelOption
  tier: EffectiveModelTier
}

type ModelPair = Pick<AgentModelOption, 'model' | 'provider'>

const samePair = (left: ModelPair, right: ModelPair): boolean =>
  left.provider === right.provider && left.model === right.model

/**
 * The ladder's levels whose model is among `options`, cheapest first.
 *
 * `options` is the form's already filtered catalogue, so a level on a model
 * that was switched off or withdrawn is simply not offered — the rule the
 * picker follows. Only the organisation's own models count: a level is never
 * matched to a person's plan or a local model that happens to share its name.
 */
export const capabilityOptions = (
  ladder: readonly EffectiveModelTier[],
  options: readonly AgentModelOption[],
): CapabilityOption[] =>
  [...ladder]
    .sort((left, right) => left.level - right.level)
    .flatMap((tier) => {
      const option = options.find((candidate) =>
        modelOptionSource(candidate) === 'ledger'
        && !candidate.selectionDisabled
        && samePair(candidate, tier))
      return option ? [{ option, tier }] : []
    })

/** The card the form's selection is, or null when it is not one of them. */
export const selectedCapability = (
  choices: readonly CapabilityOption[],
  selected: AgentModelOption | null,
): CapabilityOption | null =>
  selected && modelOptionSource(selected) === 'ledger'
    ? choices.find((choice) => samePair(choice.option, selected)) ?? null
    : null

/**
 * Which sentence an estimate is: both figures, one, or none worth a line.
 * The catalogue has one key per shape so each language orders it itself.
 */
export type EstimateShape = 'both' | 'replies' | 'tasks'

export const estimateShape = (estimate: ModelTierEstimate | null): EstimateShape | null => {
  if (!estimate) return null
  if (estimate.replies !== null && estimate.tasks !== null) return 'both'
  if (estimate.replies !== null) return 'replies'
  return estimate.tasks !== null ? 'tasks' : null
}

/** Whether any card would print an estimate, which is when the footnote is owed. */
export const hasAnyEstimate = (choices: readonly CapabilityOption[]): boolean =>
  choices.some((choice) => estimateShape(choice.tier.estimate) !== null)
