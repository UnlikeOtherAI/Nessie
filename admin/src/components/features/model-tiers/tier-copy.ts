import type { ModelTier } from '../../../facades/inference-models/model-tiers'

export type Translate = (key: string, options?: Record<string, unknown>) => string

type ModelPair = { model: string; provider: string }

/** The name people see: the administrator's own, else the level's default. */
export const tierName = (tier: Pick<ModelTier, 'label' | 'level'>, t: Translate): string =>
  tier.label ?? t(`levels.${tier.level}.name`)

/** A level's one-line explanation; administrators rename a level, never this. */
export const tierDescription = (level: number, t: Translate): string =>
  t(`levels.${level}.description`)

/** The choice a pair is offered as, or null when it is not one of them. */
export const findTier = (tiers: readonly ModelTier[], pair: ModelPair): ModelTier | null =>
  tiers.find((tier) => tier.provider === pair.provider && tier.model === pair.model) ?? null
