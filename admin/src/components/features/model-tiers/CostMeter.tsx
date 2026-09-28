import { useTranslation } from 'react-i18next'

import { MODEL_TIER_LEVELS } from '../../../facades/inference-models/model-tiers'

/**
 * A choice's cost at a glance: five short bars, as many filled as its level.
 * Relative, never a price — the level is where the administrator put the
 * model, and the bars say only "more or less than the one above".
 */
export const CostMeter = ({ level }: { level: number }) => {
  const { t } = useTranslation('modelTiers')
  return (
    <span
      aria-label={t('cost', { level })}
      className="inline-flex shrink-0 items-end gap-[2px]"
      role="img"
      title={t('cost', { level })}
    >
      {MODEL_TIER_LEVELS.map((bar) => (
        <span
          className={[
            'w-[3px] rounded-full',
            // The unlit bars take the muted text colour, faded, so they read on
            // every theme; the separator colour vanished on the dark ones.
            bar <= level ? 'bg-[color:var(--accent)]' : 'bg-[color:var(--tx3)]/30',
          ].join(' ')}
          key={bar}
          style={{ height: `${4 + bar * 2}px` }}
        />
      ))}
    </span>
  )
}
