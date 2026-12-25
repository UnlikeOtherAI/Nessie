import { modelCreditFigure } from '../../../facades/inference-models/price-format'
import type { CatalogueModel } from './tier-plan-catalogue'
import type { Translate } from './tier-copy'

/** What the price lines read off a model: its name, its provider and the rates UOA quoted for it. */
export type PricedModel = Pick<CatalogueModel, 'displayName' | 'pricing' | 'pricingState' | 'provider'>

export function modelPriceSummary(row: PricedModel, t: Translate, language: string) {
  const price = row.pricing
  const figure = (value: string | null) => value === null ? '—' : modelCreditFigure(value, language)
  return row.pricingState === 'loading' ? t('pricing.loading')
    : !price || price.status === 'unavailable' ? t('pricing.unavailable')
      : price.dimensions.length > 0 ? t('pricing.variable')
        : t('pricing.summary', { input: figure(price.input), output: figure(price.output) })
}

export function modelPriceDetails(row: PricedModel, t: Translate, language: string) {
  const price = row.pricing
  const timed = price?.dimensions.some((item) => item.time_band !== null)
  const figure = (value: string | null) => value === null ? t('pricing.unavailable')
    : modelCreditFigure(value, language)
  const base = price?.status === 'available' && !timed ? [
    { label: t('pricing.input'), value: price.input },
    { label: t('pricing.output'), value: price.output },
    ...(price.cached_input === null ? [] : [{ label: t('pricing.cachedInput'), value: price.cached_input }]),
  ] : []
  const reason = timed ? t('pricing.timeBands') : row.pricingState === 'loading' ? t('pricing.loading')
    : row.pricingState === 'unavailable' ? t('pricing.loadFailed') : t(`pricing.reasons.${price?.reason ?? 'missing'}`)
  const dimensions = (price?.dimensions ?? []).map(item => {
    const expired = item.evidence_expires_at !== null && Date.parse(item.evidence_expires_at) <= Date.now()
    const direction = item.unit === 'cached_tokens'
      ? item.direction === 'input' ? t('pricing.cachedInput') : item.label
      : t(`pricing.${item.direction}`)
    const label = item.time_band
      ? `${t(`pricing.${item.time_band}`)} · ${direction}`
      : item.label
    const conditions = [item.endpoint, item.service_tier, item.region,
      item.context_min !== null || item.context_max !== null
        ? t('pricing.context', { min: item.context_min ?? 0, max: item.context_max ?? '∞' }) : null,
      item.requires_provider_receipt ? t('pricing.receipt') : null,
    ].filter(Boolean).join(' · ')
    const value = expired ? t('pricing.expired') : figure(item.credits)
    const note = item.credits === null && !expired ? t('pricing.otherUnit', { unit: item.unit }) : undefined
    return { label, value, conditions, note }
  })
  return { base: base.map(({ label, value }) => ({ label, value: figure(value) })), reason, dimensions }
}
