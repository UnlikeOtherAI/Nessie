import { resolveModelTierAssignment } from '@nessie/schemas'

import {
  AGENT_MODEL_TIERS,
  DEFAULT_AGENT_MODEL_TIER,
  type AgentModelTier,
  type ModelTierOffer,
} from '../../../facades/inference-models/tiers'
import type { AgentModelOption } from '../../../lib/api-client'
import { modelTierDescription, modelTierName, type Translate } from './tier-copy'

/**
 * A tier as a model option.
 *
 * The picker, the agent form and the Design Assistant all work in
 * `AgentModelOption`s, so a tier is one: it spends the organisation's credits
 * (`source: 'ledger'`), its `provider` is this reserved name and its `model`
 * is the tier's id. The pair exists only inside the admin. An agent is saved
 * with `modelTier` and no pair (`tierOfOption` at every write), and read back
 * the same way (`agentModelIdentity`).
 */
export const TIER_OPTION_PROVIDER = 'nessie/tier'

type ModelPair = Pick<AgentModelOption, 'model' | 'provider'>

const isTier = (value: string): value is AgentModelTier =>
  (AGENT_MODEL_TIERS as readonly string[]).includes(value)

/** The tier an option stands for, or null when it is a person's own model. */
export const tierOfOption = (option: ModelPair | null | undefined): AgentModelTier | null =>
  option && option.provider === TIER_OPTION_PROVIDER && isTier(option.model) ? option.model : null

export const isTierOption = (option: ModelPair | null | undefined): boolean => tierOfOption(option) !== null

/** What an offer runs on, as the small line under a tier reads it. */
export const offerRunsOn = (offer: Pick<ModelTierOffer, 'displayName' | 'providerDisplayName'>): string =>
  `${offer.displayName} · ${offer.providerDisplayName}`

/** An offer as a picker reads it: who may choose it is known only on a caller's own offers. */
export type PickerOffer = ModelTierOffer & { selectable?: boolean }

const tierOption = (tier: AgentModelTier, runsOn: ModelTierOffer, t: Translate): AgentModelOption => ({
  description: modelTierDescription(tier, t),
  displayName: modelTierName(tier, t),
  model: tier,
  provider: TIER_OPTION_PROVIDER,
  // The provider line is what the tier runs on — the one fact a tier must never hide.
  providerDisplayName: offerRunsOn(runsOn),
  source: 'ledger',
})

/**
 * A level this person may not choose: listed in its place and disabled, with
 * the reason where the model would be, so it never reads as a level that
 * does not exist. `modelAvailability: 'unavailable'` is what tells it from an
 * assignment that is merely shown (`selectionDisabled` alone).
 */
const restrictedOption = (tier: AgentModelTier, offer: ModelTierOffer, t: Translate): AgentModelOption => ({
  ...tierOption(tier, offer, t),
  modelAvailability: 'unavailable',
  providerDisplayName: t('levelAccess.adminsOnly', { level: modelTierName(tier, t) }),
  selectionDisabled: true,
})

/** Whether an option is a level listed only to say that only admins can choose it. */
export const isRestrictedTierOption = (option: AgentModelOption): boolean =>
  tierOfOption(option) !== null && option.selectionDisabled === true && option.modelAvailability === 'unavailable'

/**
 * The offer a tier runs on here: its own, else the nearest one the
 * installation still assigns — which is what a run does with an agent whose
 * tier was taken off the ladder or set to No one. Null when this team is
 * offered no tier.
 */
export const offerForTier = <Offer extends ModelTierOffer>(
  offers: readonly Offer[],
  tier: AgentModelTier,
): Offer | null => resolveModelTierAssignment(offers, tier)

/**
 * The tiers a team is offered, as options, least capable first. A tier the
 * person may not choose is listed and disabled, with the reason; a tier set to
 * No one is not offered at all. `keep` is the tier an agent already has: it
 * stays choosable even where its editor could not choose it now (an unchanged
 * selection always passes), and when the tier is no longer offered it stays in
 * the list under its own name, running on what a run would use, so reopening
 * the picker never reads as having thrown the choice away. `t` is the
 * `modelTiers` namespace's.
 */
export const tierOptions = (
  offers: readonly PickerOffer[],
  t: Translate,
  keep?: AgentModelTier | null,
): AgentModelOption[] => {
  const kept = keep && !offers.some((offer) => offer.tier === keep) ? keep : null
  const runsOn = kept ? offerForTier(offers, kept) : null
  return AGENT_MODEL_TIERS.flatMap((tier) => {
    const offer = offers.find((candidate) => candidate.tier === tier)
    if (offer) {
      const restricted = offer.selectable === false && tier !== keep
      return [restricted ? restrictedOption(tier, offer, t) : tierOption(tier, offer, t)]
    }
    return tier === kept && runsOn ? [tierOption(tier, runsOn, t)] : []
  })
}

/**
 * Where a new agent starts: Medium, or the nearest level this person may
 * choose when Medium is not open to them. Null when they may choose none.
 */
export const presetTier = (offers: readonly PickerOffer[]): AgentModelTier | null =>
  offerForTier(offers.filter((offer) => offer.selectable !== false), DEFAULT_AGENT_MODEL_TIER)?.tier ?? null

/**
 * What the model field says under a level the agent already has and its
 * editor could not choose now: kept because only admins can choose it, or
 * running on another level because it is no longer offered. Null otherwise.
 */
export const keptLevelNotice = (
  offers: readonly PickerOffer[],
  selected: AgentModelTier | null,
  stored: AgentModelTier | null,
  t: Translate,
): string | null => {
  if (!selected || selected !== stored) return null
  const level = modelTierName(selected, t)
  const offer = offers.find((candidate) => candidate.tier === selected)
  if (offer) return offer.selectable === false ? t('levelAccess.keeps', { level }) : null
  const runsOn = offerForTier(offers, selected)
  return runsOn ? t('levelAccess.noLonger', { fallback: modelTierName(runsOn.tier, t), level }) : null
}

/** Every level offered here is for admins only, and this person is not one. */
export const onlyAdminLevels = (offers: readonly PickerOffer[]): boolean =>
  offers.length > 0 && offers.every((offer) => offer.selectable === false)

/**
 * An agent's model as the form holds it: its own pair when it runs on a
 * person's model, else its tier under the reserved provider.
 */
export const agentModelIdentity = (
  agent: { model?: string | null; modelTier?: AgentModelTier | null; provider?: string | null },
): ModelPair => agent.provider
  ? { model: agent.model ?? '', provider: agent.provider }
  : { model: agent.modelTier ?? DEFAULT_AGENT_MODEL_TIER, provider: TIER_OPTION_PROVIDER }
