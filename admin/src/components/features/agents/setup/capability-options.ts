import type { EffectiveModelTier } from '../../../../facades/inference-models/model-tiers'
import type { AgentModelOption } from '../../../../lib/api-client'
import { modelOptionSource } from '../designer/model-options'
import { estimateShape } from '../../model-tiers/estimate-copy'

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

/** A tool call the Design Assistant completed, as the page records it. */
export type DesignerToolCallSeen = { args: Record<string, unknown>; name: string }

/**
 * The model the Design Assistant chose in a run: the pair its last
 * `set_model` named, when that pair is one the form could actually take.
 *
 * Read from the call rather than from the form's selection at the end of the
 * run — a person may pick another card while the closing words are still
 * arriving, and a pair outside the catalogue is ignored by the form, so in
 * both cases the selection is not what the assistant suggested.
 */
export const suggestedModelPair = (
  calls: readonly DesignerToolCallSeen[],
  options: readonly AgentModelOption[],
): ModelPair | null => {
  const chosen = [...calls].reverse().find((call) => call.name === 'set_model')
  if (!chosen) return null
  const pair = { model: String(chosen.args.model ?? ''), provider: String(chosen.args.provider ?? '') }
  return options.some((option) => samePair(option, pair)) ? pair : null
}

/** Whether any card would print an estimate, which is when the footnote is owed. */
export const hasAnyEstimate = (choices: readonly CapabilityOption[]): boolean =>
  choices.some((choice) => estimateShape(choice.tier.estimate) !== null)
