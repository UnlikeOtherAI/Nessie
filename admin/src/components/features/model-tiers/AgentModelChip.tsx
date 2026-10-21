import { useTranslation } from 'react-i18next'

import { useEffectiveModelTiers } from '../../../facades/inference-models/model-tiers'
import { CostMeter } from './CostMeter'
import { findTier, tierName } from './tier-copy'
import { PersonalPlanUsage } from '../local-inference/PersonalPlanUsage'
import { useAgentAvailability } from '../../../facades/agents/hooks'
import { useAgentModelFunding } from '../../../facades/agents/model-funding'

const chipClass = 'rounded bg-[var(--accent-soft)] px-1.5 py-0.5 text-[var(--thinking)]'

/**
 * An agent's model in a row of chips — a channel's agent drawer. With simple
 * choices on and the model one of them, the chip names the choice and the
 * model follows on a line of its own in small type; otherwise the chip is the
 * provider and model as they are. Read for the agent's own team, the one its
 * picker offered it from.
 */
export const AgentModelChip = ({ agentId, model, provider, privateConversation = false, systemManaged = false }: {
  agentId: string
  model: string | null | undefined
  provider: string | null | undefined
  privateConversation?: boolean
  systemManaged?: boolean
}) => {
  const { t } = useTranslation('modelTiers')
  const privateBuiltin = privateConversation && systemManaged
  const funding = useAgentModelFunding(agentId, undefined, privateBuiltin)
  const tiers = useEffectiveModelTiers(agentId)
  const availability = useAgentAvailability(agentId, provider === 'executor/chatgpt'
    || privateConversation && systemManaged)
  const inference = availability.isError ? undefined : availability.data?.inference
  if (privateBuiltin && (funding.isPending || funding.isError)) return null
  const effective = privateBuiltin ? funding.data?.current ?? funding.data?.sharedDefault : { model, provider }
  const effectiveModel = effective?.model
  const effectiveProvider = effective?.provider
  if (effectiveProvider === 'executor/chatgpt') {
    return <PersonalPlanUsage {...(inference?.executorId ? {
      computer: { id: inference.executorId, label: inference.computerLabel },
    } : {})} />
  }
  const providerModel = [effectiveProvider, effectiveModel].filter(Boolean).join(' / ')
  if (!providerModel) return null
  const tier = tiers.data?.enabled && effectiveModel && effectiveProvider
    ? findTier(tiers.data.tiers, { model: effectiveModel, provider: effectiveProvider })
    : null
  if (!tier) return <span className={chipClass}>{providerModel}</span>
  return (
    <>
      <span className={`${chipClass} inline-flex items-center gap-1.5`}>
        {tierName(tier, t)}
        <CostMeter level={tier.level} />
      </span>
      <span className="basis-full text-[10px] font-normal leading-4 text-[color:var(--tx3)]">
        {providerModel}
      </span>
    </>
  )
}
