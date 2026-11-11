import { useTranslation } from 'react-i18next'

import { AGENT_MODEL_TIERS, type AgentModelTier } from '../../../facades/inference-models/tiers'

/**
 * A tier at a glance: six short bars, as many filled as the tier's place on
 * the ladder. Relative, never a price — the bars say only "more or less than
 * the one beside it".
 */
export const CostMeter = ({ tier }: { tier: AgentModelTier }) => {
  const { t } = useTranslation('modelTiers')
  const filled = AGENT_MODEL_TIERS.indexOf(tier) + 1
  const label = t('cost', { level: filled, of: AGENT_MODEL_TIERS.length })
  return (
    <span aria-label={label} className="inline-flex shrink-0 items-end gap-[2px]" role="img" title={label}>
      {AGENT_MODEL_TIERS.map((entry, index) => (
        <span
          className={[
            'w-[3px] rounded-full',
            // The unlit bars take the muted text colour, faded, so they read on
            // every theme; the separator colour vanished on the dark ones.
            index < filled ? 'bg-[color:var(--accent)]' : 'bg-[color:var(--tx3)]/30',
          ].join(' ')}
          key={entry}
          style={{ height: `${6 + index * 2}px` }}
        />
      ))}
    </span>
  )
}
