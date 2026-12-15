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

/** A place's name: Anywhere, United States only, European Union only. */
export const residencyName = (residency: ModelResidency, t: Translate): string => t(`residency.${residency}.name`)

/** Where a residency's models run, in one line. */
export const residencyDescription = (residency: ModelResidency, t: Translate): string =>
  t(`residency.${residency}.description`)

/** "Processed in the European Union.", for a region; null for Anywhere, which promises nothing. */
export const residencyProcessed = (residency: ModelResidency, t: Translate): string | null =>
  residency === 'global' ? null : t(`residency.${residency}.processed`)

/** A place's price tag: "Standard price", "10% more", or "Not available" when nothing runs there. */
export const residencyPriceTag = (
  residency: ModelResidency,
  surchargePercent: Readonly<Record<ModelResidency, number>>,
  available: boolean,
  t: Translate,
): { more: boolean; text: string } => {
  if (!available) return { more: false, text: t('residency.price.unavailable') }
  const percent = surchargePercent[residency]
  return percent > 0
    ? { more: true, text: t('residency.price.surcharge', { percent }) }
    : { more: false, text: t('residency.price.standard') }
}

/**
 * The small line under a chosen level: the model it runs on and, in a
 * region, where its requests are processed.
 */
export const runsOnLine = (runsOn: string, residency: ModelResidency | null, t: Translate): string => {
  const processed = residency ? residencyProcessed(residency, t) : null
  return processed ? t('runsOnModelIn', { model: runsOn, processed }) : t('runsOnModel', { model: runsOn })
}
