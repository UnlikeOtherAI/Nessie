import type { AgentModelTier, ModelResidency } from '../../../facades/inference-models/tiers'

export type Translate = (key: string, options?: Record<string, unknown>) => string

/** The written guide both AI models screens and Model profiles link to from their help. */
export const MODELS_GUIDE_HREF = 'https://nessie.works/docs/agents#where-models-run'

/**
 * The words for a tier and a residency, in one place. Every key is in the
 * `modelTiers` namespace, so `t` is that namespace's wherever these are used.
 */

/** A tier's name: Low, Medium, High, Extra high, Max, Ultra. */
export const modelTierName = (tier: AgentModelTier, t: Translate): string => t(`tiers.${tier}.name`)

/** What a tier is for, in one line. */
export const modelTierDescription = (tier: AgentModelTier, t: Translate): string => t(`tiers.${tier}.description`)

/** A residency's name: Europe only, Europe and United States, Anywhere. */
export const residencyName = (residency: ModelResidency, t: Translate): string => t(`residency.${residency}.name`)

/** Where a residency's models run, in one line. */
export const residencyDescription = (residency: ModelResidency, t: Translate): string =>
  t(`residency.${residency}.description`)
