import type { StoredAgentThinking } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'

import { useAgentAvailability } from '../../../facades/agents/hooks'
import { useAgentModelFunding } from '../../../facades/agents/model-funding'
import { useModelTierOffers, type AgentModelTier } from '../../../facades/inference-models/tiers'
import { fundingModelIdentity } from '../agents/designer/model-funding-options'
import { PersonalPlanUsage } from '../local-inference/PersonalPlanUsage'
import { CostMeter } from './CostMeter'
import { modelTierName } from './tier-copy'
import { agentModelIdentity, offerForTier, offerRunsOn, tierOfOption } from './tier-options'

const chipClass = 'rounded bg-[var(--accent-soft)] px-1.5 py-0.5 text-[var(--thinking)]'

/**
 * An agent's model in a row of chips — a channel's agent drawer. One of the
 * organisation's is its tier's name and meter — "High · Deep thinking" when
 * the agent thinks other than as the level is set — with the model it runs on for
 * the agent's own team following on a line of its own in small type; a
 * person's own model is the provider and model as they are.
 */
export const AgentModelChip = ({
  agentId, model, modelTier, provider, privateConversation = false, systemManaged = false, thinking = null,
}: {
  agentId: string
  model: string | null | undefined
  modelTier?: AgentModelTier | null | undefined
  provider: string | null | undefined
  /** Quick or Deep; Standard adds nothing. */
  thinking?: StoredAgentThinking | undefined
  privateConversation?: boolean
  systemManaged?: boolean
}) => {
  const { t } = useTranslation('modelTiers')
  const privateBuiltin = privateConversation && systemManaged
  const funding = useAgentModelFunding(agentId, undefined, privateBuiltin)
  const availability = useAgentAvailability(agentId, provider === 'executor/chatgpt'
    || privateConversation && systemManaged)
  const inference = availability.isError ? undefined : availability.data?.inference
  const agent = { model, modelTier, provider, systemManaged }
  const identity = privateBuiltin ? fundingModelIdentity(agent, funding.data) : agentModelIdentity(agent)
  const tier = tierOfOption(identity)
  const offers = useModelTierOffers(agentId, tier !== null)
  if (privateBuiltin && (funding.isPending || funding.isError)) return null
  if (identity.provider === 'executor/chatgpt') {
    return <PersonalPlanUsage {...(inference?.executorId ? {
      computer: { id: inference.executorId, label: inference.computerLabel },
    } : {})} />
  }
  if (!tier) {
    const providerModel = [identity.provider, identity.model].filter(Boolean).join(' / ')
    return providerModel ? <span className={chipClass}>{providerModel}</span> : null
  }
  const runsOn = offerForTier(offers.data?.tiers ?? [], tier)
  return (
    <>
      <span className={`${chipClass} inline-flex items-center gap-1.5`}>
        {thinking ? t(`chip.${thinking}`, { level: modelTierName(tier, t) }) : modelTierName(tier, t)}
        <CostMeter tier={tier} />
      </span>
      {runsOn ? (
        <span className="basis-full text-[10px] font-normal leading-4 text-[color:var(--tx3)]">
          {offerRunsOn(runsOn)}
        </span>
      ) : null}
    </>
  )
}
