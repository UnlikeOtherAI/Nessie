import type { ModelTierOffer } from '../../../../facades/inference-models/tiers'
import type { AgentModelOption } from '../../../../lib/api-client'
import { estimateShape } from '../../model-tiers/estimate-copy'
import { isRestrictedTierOption, offerForTier, tierOfOption } from '../../model-tiers/tier-options'

/**
 * Simple setup's "How capable should it be?": the tiers this team is offered,
 * as the choices a person may actually make here
 * (docs/plans/2026-10-05-agent-setup-modes.md → "The level cards").
 *
 * Pure, so what is offered, what is selected and how an estimate reads are
 * tested without React.
 */

export type CapabilityOption = {
  /** The tier as the team is offered it: the model behind it and what credits buy on it. */
  offer: ModelTierOffer
  /** The picker's own option for the tier: what choosing the card selects. */
  option: AgentModelOption
  /** Why this person may not choose it — only admins can — or null when they may. */
  restricted: string | null
}

/**
 * The tiers among `options` that this team runs, least capable first.
 *
 * `options` is the form's own list (`tierOptions`), so a tier it does not
 * carry — an assignment shown but not selectable, a level set to No one — is
 * simply not a card. A level only admins can choose is a card that cannot be
 * chosen and says why; a level an agent keeps after it stopped being offered
 * is a card running on the level a run would use. A tier is never matched to
 * a person's plan or a local model.
 */
export const capabilityOptions = (
  offers: readonly ModelTierOffer[],
  options: readonly AgentModelOption[],
): CapabilityOption[] => options.flatMap((option) => {
  const tier = tierOfOption(option)
  const restricted = isRestrictedTierOption(option)
  if (!tier || (option.selectionDisabled && !restricted)) return []
  const offer = offerForTier(offers, tier)
  if (!offer) return []
  return [{ offer: { ...offer, tier }, option, restricted: restricted ? option.providerDisplayName : null }]
})

/** The card the form's selection is, or null when it is not one of them. */
export const selectedCapability = (
  choices: readonly CapabilityOption[],
  selected: AgentModelOption | null,
): CapabilityOption | null => {
  const tier = tierOfOption(selected)
  return tier ? choices.find((choice) => choice.offer.tier === tier) ?? null : null
}

/** Whether any card would print an estimate, which is when the footnote is owed. */
export const hasAnyEstimate = (choices: readonly CapabilityOption[]): boolean =>
  choices.some((choice) => estimateShape(choice.offer.estimate) !== null)
