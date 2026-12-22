import { useTranslation } from 'react-i18next'
import { modelPriceDetails, modelPriceSummary, type PricedModel } from './model-price-copy'

export const ModelPriceSummary = ({ row }: { row: PricedModel }) => {
  const { t, i18n } = useTranslation('aiModels')
  return <span className="mt-1 block text-xs text-[color:var(--tx2)]">
    {modelPriceSummary(row, t, i18n.language)}
  </span>
}

/** UOA-authored rates; formatting changes neither the unit nor the amount. */
export const ModelPriceDetails = ({ row }: { row: PricedModel }) => {
  const { t, i18n } = useTranslation('aiModels')
  const { base, reason, dimensions } = modelPriceDetails(row, t, i18n.language)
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
          <dd className="tabular-nums">{value}</dd>
        </div>)}
      </dl> : <p className="text-xs text-[color:var(--tx2)]">
        {reason}
      </p>}
    </div>
    {dimensions.length ? <dl className="grid gap-3 border-t border-[color:var(--sep)] pt-3">
      {dimensions.map(({ label, value, conditions, note }, index) => (
        <div className="min-w-0" key={`${label}-${index}`}>
          <dt className="break-words text-xs text-[color:var(--tx2)]">{label}</dt>
          <dd className="tabular-nums">{value}</dd>
          {conditions ? <dd className="break-words text-xs text-[color:var(--tx3)]">{conditions}</dd> : null}
          {note ? <dd className="text-xs text-[color:var(--tx3)]">{note}</dd> : null}
        </div>
      ))}
    </dl> : null}
    <p className="text-xs text-[color:var(--tx3)]">{t('pricing.estimate')}</p>
  </div>
}
