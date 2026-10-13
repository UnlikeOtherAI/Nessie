import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useUoaCompanyStorage, useUoaCompanyStorageActions } from '../../../facades/billing/company-storage'
import { formatBillingMinorAmount } from '../../../facades/billing/money-presentation'
import { billingActionErrorMessage } from '../../../facades/billing/action-errors'
import { useBillingLocale } from '../../../facades/billing/presentation'
import { useTeamContentContext } from '../../../providers/useTeamContentContext'
import { openBillingHostedRedirect } from '../../../facades/billing/hosted-navigation'
import { useMutation } from '../../../providers/useContentMutation'
import { useProductAccess } from '../../../facades/billing/product-access'
import { Notice } from '../../primitives/Notice'

/** The one company-storage home; upload notices lead here when setup is needed. */
export const UoaCompanyStoragePanel = () => {
  const { t } = useTranslation('billing')
  const locale = useBillingLocale()
  const context = useTeamContentContext()
  const storage = useUoaCompanyStorage()
  const access = useProductAccess().data
  const { setup, recover } = useUoaCompanyStorageActions()
  const invoice = useMutation({ mutationFn: (url: string) =>
    openBillingHostedRedirect({ redirect_url: url }, context) })
  const [acceptedAction, setAcceptedAction] = useState<string | null>(null)
  if (!storage.manager) return null
  const value = storage.data
  const actionKey = value?.setup ? JSON.stringify(value.setup.action) : null
  const accepted = actionKey !== null && acceptedAction === actionKey
  const error = setup.error ?? recover.error ?? invoice.error
  const pending = setup.isPending || recover.isPending || invoice.isPending
  const money = (minor: string, currency: string) => formatBillingMinorAmount(locale, minor, currency)
  const date = (timestamp: string) => new Intl.DateTimeFormat(locale, {
    year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
    timeZoneName: 'short' }).format(new Date(timestamp))
  const refresh = <button className="admin-button admin-button-secondary admin-button-compact"
    disabled={storage.isFetching} onClick={() => void storage.refetch()} type="button">{t('companyStorage.refresh')}</button>
  return <section data-testid="uoa-company-storage">
    <div className="mb-3 flex items-center justify-between gap-3">
      <h2 className="admin-section-heading">{t('companyStorage.title')}</h2>{refresh}
    </div>
    {!value ? <Notice tone="neutral" size="sm">{t(storage.isLoading ? 'companyStorage.loading' : 'companyStorage.unavailable')}</Notice>
      : <div className="record-list-frame space-y-4 px-5 py-4">
        {access?.availability === 'available' && access.storageUsedBytes !== null && access.storageCapacityBytes !== null
          && <div className="text-sm text-[color:var(--tx2)]">
            <p>{t('companyStorage.usage', { used: `${new Intl.NumberFormat(locale, { maximumFractionDigits: 1 })
              .format(Number(access.storageUsedBytes) / 1_000_000)} MB`,
            capacity: `${new Intl.NumberFormat(locale, { maximumFractionDigits: 1 })
              .format(Number(access.storageCapacityBytes) / 1_000_000)} MB` })}</p>
            {access.databaseMeasuredAt && <p>{t('companyStorage.measured', { date: date(access.databaseMeasuredAt) })}</p>}
          </div>}
        {value.subscription && <div>
          <p className="font-medium">{t('companyStorage.capacity', { count: value.subscription.purchased_blocks })}</p>
          <p className="text-sm text-[color:var(--tx2)]">{t('companyStorage.unit', {
            price: money(value.subscription.unit_amount_minor, value.subscription.currency) })}</p>
          {value.subscription.current_period_end && <p className="text-sm text-[color:var(--tx2)]">
            {t('companyStorage.renewal', { date: date(value.subscription.current_period_end) })}</p>}
        </div>}
        {value.setup && <div className="space-y-3">
          <p className="font-medium">{t('companyStorage.unit', { price: money(value.setup.unit_amount_minor, value.setup.currency) })}</p>
          <p className="text-sm text-[color:var(--tx2)]">{t('companyStorage.setupCharge', {
            price: money(value.setup.current_cycle_proration_minor, value.setup.currency) })}</p>
          <p className="whitespace-pre-wrap text-sm">{value.setup.consent_text}</p>
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" checked={accepted} disabled={pending}
              onChange={event => setAcceptedAction(event.target.checked ? actionKey : null)} />
            {t('companyStorage.accept')}
          </label>
          <button className="admin-button admin-button-primary" type="button" disabled={!accepted || pending}
            onClick={() => value.setup && setup.mutate({ catalogId: value.setup.action.body.catalog_id,
              consentVersion: value.setup.consent_version, accepted: true })}>{t('companyStorage.setup')}</button>
        </div>}
        {!value.setup && !value.subscription && !value.pending_expansion && !value.payment_recoveries.length
          && <p className="text-sm text-[color:var(--tx2)]">
          {t(value.state === 'billing_region_required' ? 'companyStorage.regionRequired'
            : value.state === 'ready' ? 'companyStorage.ready' : 'companyStorage.preparing')}</p>}
        {value.pending_expansion && <Notice tone="warning" size="sm">
          <p>{t('companyStorage.pending', { count: value.pending_expansion.required_blocks })}</p>
          {value.pending_expansion.invoice_amount_minor !== null && value.pending_expansion.invoice_currency !== null
            && <p>{t('companyStorage.invoiceAmount', { price: money(value.pending_expansion.invoice_amount_minor,
              value.pending_expansion.invoice_currency) })}</p>}
          {value.pending_expansion.invoice_url && <button className="admin-button admin-button-secondary mt-2"
            disabled={pending} type="button" onClick={() => invoice.mutate(value.pending_expansion!.invoice_url!)}>
            {t('companyStorage.payInvoice')}</button>}
          {value.pending_expansion.recovery_action && <button className="admin-button admin-button-secondary mt-2"
            disabled={pending} type="button" onClick={() => recover.mutate(value.pending_expansion!.id)}>
            {t('companyStorage.recover')}</button>}
        </Notice>}
        {value.payment_recoveries.map(item => <Notice key={item.incident_id} tone="warning" size="sm">
          <p>{t('companyStorage.recovery', { price: money(item.invoice_amount_minor, item.invoice_currency),
            deadline: date(item.grace_ends_at) })}</p>
          {item.invoice_url && <button className="admin-button admin-button-secondary mt-2"
            type="button" disabled={pending} onClick={() => invoice.mutate(item.invoice_url!)}>{t('companyStorage.payInvoice')}</button>}
        </Notice>)}
      </div>}
    {error && <Notice className="mt-3" tone="danger" size="sm" role="alert">{billingActionErrorMessage(error)}</Notice>}
  </section>
}
