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
 * The offer a tier runs on here: its own, else the nearest one the
 * installation still assigns — which is what a run does with an agent whose
 * tier was taken off the ladder. Null when this team is offered no tier.
 */
export const offerForTier = (
  offers: readonly ModelTierOffer[],
  tier: AgentModelTier,
): ModelTierOffer | null => resolveModelTierAssignment(offers, tier)

/**
 * The tiers a team is offered, as options, least capable first. `keep` is the
 * tier an agent already has: when the installation no longer offers it, it
 * stays in the list under its own name, running on what a run would use, so
 * reopening the picker never reads as having thrown the choice away. `t` is
 * the `modelTiers` namespace's.
 */
export const tierOptions = (
  offers: readonly ModelTierOffer[],
  t: Translate,
  keep?: AgentModelTier | null,
): AgentModelOption[] => {
  const kept = keep && !offers.some((offer) => offer.tier === keep) ? keep : null
  const runsOn = kept ? offerForTier(offers, kept) : null
  return AGENT_MODEL_TIERS.flatMap((tier) => {
    const offer = offers.find((candidate) => candidate.tier === tier)
    if (offer) return [tierOption(tier, offer, t)]
    return tier === kept && runsOn ? [tierOption(tier, runsOn, t)] : []
  })
}

/**
 * An agent's model as the form holds it: its own pair when it runs on a
 * person's model, else its tier under the reserved provider.
 */
export const agentModelIdentity = (
  agent: { model?: string | null; modelTier?: AgentModelTier | null; provider?: string | null },
): ModelPair => agent.provider
  ? { model: agent.model ?? '', provider: agent.provider }
  : { model: agent.modelTier ?? DEFAULT_AGENT_MODEL_TIER, provider: TIER_OPTION_PROVIDER }
