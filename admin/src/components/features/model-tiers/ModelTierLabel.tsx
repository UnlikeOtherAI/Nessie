import type { StoredAgentThinking } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'

import type { AgentModelTier } from '../../../facades/inference-models/tiers'
import { PersonalPlanUsage } from '../local-inference/PersonalPlanUsage'
import { CostMeter } from './CostMeter'
import { modelTierName } from './tier-copy'

type ModelTierLabelProps = {
  /** A person's own model, by its own name. Ignored when `tier` is set. */
  displayName?: string
  provider?: string
  /** What the tier runs on for this team; absent when it is offered no model. */
  runsOn?: string
  /** Quick or Deep thinking on the tier; Standard adds nothing. */
  thinking?: StoredAgentThinking
  /** The tier, when the agent runs on the organisation's models. */
  tier: AgentModelTier | null
}

/**
 * A model as people are shown it. One of the organisation's is its tier's
 * name and meter, with the model it runs on in small type underneath; a
 * person's own model is its own name.
 */
export const ModelTierLabel = ({ displayName, provider, runsOn, thinking = null, tier }: ModelTierLabelProps) => {
  const { t } = useTranslation('modelTiers')
  if (provider === 'executor/chatgpt') return <PersonalPlanUsage />
  if (!tier) return <>{displayName}</>
  return (
    <span className="inline-grid gap-0.5">
      <span className="inline-flex items-center gap-2">
        <span>{thinking ? t(`chip.${thinking}`, { level: modelTierName(tier, t) }) : modelTierName(tier, t)}</span>
        <CostMeter tier={tier} />
      </span>
      {runsOn ? (
        <span className="text-[10px] leading-4 text-[color:var(--tx3)]">{t('runsOnModel', { model: runsOn })}</span>
      ) : null}
    </span>
  )
}
