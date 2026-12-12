import { advertisingPolicySource } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'

function AdvertisingBudgetPolicy({ platform, terms }: { platform: unknown; terms: Record<string, unknown> }) {
  const { t } = useTranslation('recruits')
  if (terms.platform !== platform || platform !== 'amazon' && platform !== 'microsoft') return null
  const source = advertisingPolicySource(platform, terms.policyId, terms.sourceUrl)
  const overdelivery = terms.overdelivery
  const percent = overdelivery && typeof overdelivery === 'object' && 'maximumAdditionalPercent' in overdelivery
    ? overdelivery.maximumAdditionalPercent : null
  return <div className="mt-2 space-y-1 text-sm">
    <p>{t('advertising.averageDaily')}</p>
    <p>{platform === 'amazon' ? t('advertising.amazonDelivery', { percent }) : t('advertising.microsoftDelivery')}</p>
    <p>{typeof terms.verifiedBillingPeriodLimit === 'number' ? t('advertising.monthlyLimit', {
      amount: terms.verifiedBillingPeriodLimit, currency: terms.currency,
    }) : t('advertising.monthlyUnknown')}</p>
    {source ? <a className="inline-block underline" href={source} rel="noopener noreferrer" target="_blank">
      {platform === 'amazon' ? t('advertising.amazonPolicySource') : t('advertising.microsoftPolicySource')}
    </a> : null}
  </div>
}

export function AdvertisingApprovalTerms({ context }: { context: Record<string, unknown> }) {
  const { t: recruits } = useTranslation('recruits')
  const terms = context.advertisingBudgetTerms
  return <>
    <dl className="mt-2 grid gap-1 text-sm">
      {([
        ['client', context['advertisingClient']],
        ['alert', context['advertisingAlert']], ['campaign', context['advertisingCampaign']],
        ['account', [context['advertisingPlatform'], context['advertisingAccount']].filter(Boolean).join(' / ')],
        ['daily', typeof context['advertisingDailyBudget'] === 'number'
          ? [context['advertisingDailyBudget'], context['advertisingCurrency']].filter(value => value != null).join(' ') : ''],
        ['maximum', typeof context['advertisingMaximum'] === 'number'
          ? [context['advertisingMaximum'], context['advertisingCurrency']].join(' ') : ''],
        ['reservation', typeof context['advertisingReservation'] === 'number'
          ? [context['advertisingReservation'], context['advertisingCurrency']].join(' ') : ''],
        ['zone', context['advertisingTimeZone']], ['start', context['advertisingStart']],
        [context['advertisingPlatform'] === 'amazon' || context['advertisingPlatform'] === 'microsoft'
          ? 'exclusiveEnd' : 'end', context['advertisingEnd']],
        ['deliveryDates', context['advertisingDeliveryDates']],
        ['status', context['advertisingStatus']],
      ] as const).map(([key, value]) => typeof value === 'string' && value ? <div key={key}>
        <dt className="inline font-semibold">{recruits('advertising.terms.' + key)} </dt><dd className="inline">{value}</dd>
      </div> : null)}
    </dl>
    {terms && typeof terms === 'object' && !Array.isArray(terms) ? <AdvertisingBudgetPolicy
      platform={context.advertisingPlatform} terms={terms as Record<string, unknown>} /> : null}
  </>
}
