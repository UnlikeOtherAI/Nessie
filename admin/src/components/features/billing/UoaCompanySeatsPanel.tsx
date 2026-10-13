import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useUoaCompanySeats, useUoaCompanySeatCheckout } from '../../../facades/billing/company-seats'
import { formatBillingMinorAmount } from '../../../facades/billing/money-presentation'
import { useBillingLocale } from '../../../facades/billing/presentation'
import { billingActionErrorMessage } from '../../../facades/billing/action-errors'
import { Notice } from '../../primitives/Notice'

/** Company seats' owning home; history and member admission notices lead to billing. */
export const UoaCompanySeatsPanel = () => {
  const { t } = useTranslation('billing')
  const locale = useBillingLocale()
  const seats = useUoaCompanySeats()
  const checkout = useUoaCompanySeatCheckout()
  const [acceptedAction, setAcceptedAction] = useState<string | null>(null)
  if (!seats.manager) return null
  const value = seats.data
  const money = (minor: string, currency: string) => formatBillingMinorAmount(locale, minor, currency)
  const date = (timestamp: string) => new Intl.DateTimeFormat(locale, {
    year: 'numeric', month: 'short', day: 'numeric', timeZoneName: 'short' }).format(new Date(timestamp))
  return <section data-testid="uoa-company-seats" className="mb-6">
    <div className="mb-3 flex items-center justify-between gap-3">
      <h2 className="admin-section-heading">{t('companySeats.title')}</h2>
      <button className="admin-button admin-button-secondary admin-button-compact" type="button"
        disabled={seats.isFetching} onClick={() => void seats.refetch()}>{t('companyStorage.refresh')}</button>
    </div>
    {!value ? <Notice tone="neutral" size="sm">{t(seats.isLoading ? 'companySeats.loading' : 'companySeats.unavailable')}</Notice>
      : <div className="space-y-4">
        {(value.offers.length > 0 || value.agreements.length > 0)
          && <p className="text-sm text-[color:var(--tx2)]">{t('companySeats.humans', { count: value.current_human_count })}</p>}
        {value.offers.map(offer => {
          const key = JSON.stringify(offer.action)
          return <div key={offer.id} className="record-list-frame space-y-3 px-5 py-4">
            <p className="font-medium">{offer.name} · {t('companySeats.unit', {
              price: money(offer.unit_amount_minor, offer.currency) })}</p>
            <p className="whitespace-pre-wrap text-sm">{offer.consent_text}</p>
            <label className="flex items-start gap-2 text-sm">
              <input type="checkbox" checked={acceptedAction === key} disabled={checkout.isPending}
                onChange={event => setAcceptedAction(event.target.checked ? key : null)} />{t('companySeats.accept')}
            </label>
            <button className="admin-button admin-button-primary" type="button"
              disabled={acceptedAction !== key || checkout.isPending}
              onClick={() => checkout.mutate({ offerId: offer.action.body.offer_id,
                termsVersion: offer.action.body.terms_version, accepted: true })}>{t('companySeats.subscribe')}</button>
          </div>
        })}
        {value.agreements.map(agreement => <div key={agreement.id} className="record-list-frame px-5 py-4">
          <p>{t('companySeats.activeFrom', { date: date(agreement.effective_at) })}</p>
          <p className="text-sm text-[color:var(--tx2)]">{t('companySeats.unit', {
            price: money(agreement.unit_amount_minor, agreement.currency) })}</p>
          {agreement.ends_at && <p className="text-sm text-[color:var(--tx2)]">
            {t('companySeats.endsAt', { date: date(agreement.ends_at) })}</p>}
        </div>)}
        {!value.offers.length && !value.agreements.length && <Notice tone="neutral" size="sm">
          {t(value.state === 'billing_region_required' ? 'companyStorage.regionRequired' : 'companySeats.preparing')}
        </Notice>}
        {value.usage.pending_effective_at && <p className="text-sm text-[color:var(--tx2)]">
          {t('companySeats.usageStarts', { date: date(value.usage.pending_effective_at), currency: value.usage.currency })}</p>}
        {!value.usage.terms_collectible && <p className="text-sm text-[color:var(--tx2)]">{t('companySeats.inferenceSeparate')}</p>}
      </div>}
    {checkout.error && <Notice className="mt-3" tone="danger" size="sm" role="alert">
      {billingActionErrorMessage(checkout.error)}</Notice>}
  </section>
}
