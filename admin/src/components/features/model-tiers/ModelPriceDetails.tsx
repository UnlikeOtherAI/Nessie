import { useTranslation } from 'react-i18next'
import { modelCreditFigure } from '../../../facades/inference-models/price-format'
import type { CatalogueModel } from './tier-plan-catalogue'

/** What the price lines read off a model: its name, its provider and the rates UOA quoted for it. */
type PricedModel = Pick<CatalogueModel, 'displayName' | 'pricing' | 'pricingState' | 'provider'>

export const ModelPriceSummary = ({ row }: { row: PricedModel }) => {
  const { t, i18n } = useTranslation('aiModels')
  const price = row.pricing
  const figure = (value: string | null) => value === null ? '—' : modelCreditFigure(value, i18n.language)
  return <span className="mt-1 block text-xs text-[color:var(--tx2)]">
    {row.pricingState === 'loading' ? t('pricing.loading')
      : !price || price.status === 'unavailable' ? t('pricing.unavailable')
        : price.dimensions.length > 0 ? t('pricing.variable')
          : t('pricing.summary', { input: figure(price.input), output: figure(price.output) })}
  </span>
}

/** UOA-authored rates; formatting changes neither the unit nor the amount. */
export const ModelPriceDetails = ({ row }: { row: PricedModel }) => {
  const { t, i18n } = useTranslation('aiModels')
  const price = row.pricing
  const timed = price?.dimensions.some((item) => item.time_band !== null)
  const figure = (value: string | null) => value === null ? t('pricing.unavailable')
    : modelCreditFigure(value, i18n.language)
  const base = price?.status === 'available' && !timed ? [
    { label: t('pricing.input'), value: price.input },
    { label: t('pricing.output'), value: price.output },
    ...(price.cached_input === null ? [] : [{ label: t('pricing.cachedInput'), value: price.cached_input }]),
  ] : []
  return <div className="grid min-w-0 gap-4 text-sm text-[color:var(--tx)]">
    <dl className="grid gap-3 sm:grid-cols-2">
      <div><dt className="text-xs text-[color:var(--tx3)]">{t('pricing.modelName')}</dt>
        <dd className="break-words">{row.displayName}</dd></div>
      <div><dt className="text-xs text-[color:var(--tx3)]">{t('pricing.providerId')}</dt>
        <dd className="break-all font-mono text-xs">{row.provider}</dd></div>
    </dl>
    <div>
      <h3 className="mb-2 font-medium">{t('pricing.heading')}</h3>
      {base.length ? <dl className="grid gap-2 sm:grid-cols-3">
        {base.map(({ label, value }) => <div key={label}>
          <dt className="text-xs text-[color:var(--tx3)]">{label}</dt>
          <dd className="tabular-nums">{figure(value)}</dd>
        </div>)}
      </dl> : <p className="text-xs text-[color:var(--tx2)]">
        {timed ? t('pricing.timeBands') : row.pricingState === 'loading' ? t('pricing.loading')
          : row.pricingState === 'unavailable' ? t('pricing.loadFailed')
          : t(`pricing.reasons.${price?.reason ?? 'missing'}`)}
      </p>}
    </div>
    {price?.dimensions.length ? <dl className="grid gap-3 border-t border-[color:var(--sep)] pt-3">
      {price.dimensions.map((item, index) => {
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
        return <div className="min-w-0" key={`${item.label}-${index}`}>
          <dt className="break-words text-xs text-[color:var(--tx2)]">{label}</dt>
          <dd className="tabular-nums">{expired ? t('pricing.expired') : figure(item.credits)}</dd>
          {conditions ? <dd className="break-words text-xs text-[color:var(--tx3)]">{conditions}</dd> : null}
          {item.credits === null && !expired ? <dd className="text-xs text-[color:var(--tx3)]">
            {t('pricing.otherUnit', { unit: item.unit })}</dd> : null}
        </div>
      })}
    </dl> : null}
    <p className="text-xs text-[color:var(--tx3)]">{t('pricing.estimate')}</p>
  </div>
}
