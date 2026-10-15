import { useTranslation } from 'react-i18next'

import type { ModelTier } from '../../../facades/inference-models/model-tiers'
import { CostMeter } from './CostMeter'
import { findTier, tierName } from './tier-copy'
import { PersonalPlanUsage } from '../local-inference/PersonalPlanUsage'

type ModelTierLabelProps = {
  /** The model's own name, shown as it is when it is not one of the choices. */
  displayName: string
  model: string
  provider: string
  /** The provider's name for the small line; the service id when unknown. */
  providerDisplayName?: string
  tiers: readonly ModelTier[] | null
}

/**
 * A model as people are shown it. With simple choices on and this model one
 * of them, that is the choice's name and cost, with the model it runs on in
 * small type underneath; otherwise it is the model's own name.
 */
export const ModelTierLabel = ({
  displayName,
  model,
  provider,
  providerDisplayName,
  tiers,
}: ModelTierLabelProps) => {
  const { t } = useTranslation('modelTiers')
  if (provider === 'executor/chatgpt') return <PersonalPlanUsage />
  const tier = tiers ? findTier(tiers, { model, provider }) : null
  if (!tier) return <>{displayName}</>
  return (
    <span className="inline-grid gap-0.5">
      <span className="inline-flex items-center gap-2">
        <span>{tierName(tier, t)}</span>
        <CostMeter level={tier.level} />
      </span>
      <span className="text-[10px] leading-4 text-[color:var(--tx3)]">
        {t('runsOn', { model: displayName, provider: providerDisplayName ?? provider })}
      </span>
    </span>
  )
}
