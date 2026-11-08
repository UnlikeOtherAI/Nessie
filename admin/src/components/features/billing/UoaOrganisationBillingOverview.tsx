import { Fragment, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { BillingOrganisationSectionV1, BillingOrganisationFundingV1 } from '@unlikeotherai/billing-statement-protocol'
import { useUoaOrganisationBilling } from '../../../facades/billing/organisation'
import { isAppStoreApp } from '../../../lib/app-store-app'
import { QueryState } from '../../shared/QueryState'
import { SettingsGroup, SettingsLinkRow } from '../../shared/SettingsRows'
import { Notice } from '../../primitives/Notice'
import { UoaBillingBuyCreditsDialog } from './UoaBillingBuyCreditsDialog'
import { UoaBillingAutoTopUpDialog } from './UoaBillingAutoTopUpDialog'
import { UoaBillingSubscriptionControls } from './UoaBillingSubscriptionControls'
import { UoaBillingRecurringAddonsPanel } from './UoaBillingRecurringAddonsPanel'
import { BillingSupportLink } from './BillingSupportLink'

const Funding = ({ data }: { data: BillingOrganisationFundingV1 }) => {
  const { t } = useTranslation('billing')
  const [buy, setBuy] = useState(false)
  const [automatic, setAutomatic] = useState(false)
  if (isAppStoreApp()) return <BillingSupportLink />
  return <section className="grid gap-4">
    <div className="flex flex-wrap gap-3">
      <button className="admin-button admin-button-primary" disabled={!data.capabilities.can_top_up}
        onClick={() => setBuy(true)} type="button">{t('credits.buyCredits')}</button>
      <button className="admin-button admin-button-secondary" disabled={!data.capabilities.can_manage_automatic_top_up}
        onClick={() => setAutomatic(true)} type="button">
        {t('credits.autoTopUp')}
      </button>
    </div>
    <p className="text-sm text-[color:var(--tx2)]">{data.automatic_top_up.display_status} · {data.automatic_top_up.description}</p>
    {!data.capabilities.can_top_up && <p className="text-sm text-[color:var(--tx2)]">{data.funding_policy.description}</p>}
    {buy && <UoaBillingBuyCreditsDialog credits={data} open onClose={() => setBuy(false)} />}
    {automatic && <UoaBillingAutoTopUpDialog credits={data} open onClose={() => setAutomatic(false)} />}
  </section>
}

const OverviewSection = <T,>({ title, section, retry, refreshing, children }: {
  title: string
  section: BillingOrganisationSectionV1<T>
  retry: () => void
  refreshing: boolean
  children: (data: T) => ReactNode
}) => {
  const { t } = useTranslation('billing')
  if (section.state === 'confirmed') return <>{children(section.data)}</>
  return <section className="grid gap-2" role={section.state === 'unavailable' ? 'alert' : 'status'}>
    <h2 className="admin-section-heading">{title}</h2>
    <p className="text-sm text-[color:var(--tx2)]">{section.message}</p>
    {section.state === 'unavailable' && <button className="admin-button admin-button-secondary justify-self-start"
      disabled={refreshing} onClick={retry} type="button">{t('cycles.retry')}</button>}
  </section>
}

export const UoaOrganisationBillingOverview = () => {
  const { t, i18n } = useTranslation('billing')
  const overview = useUoaOrganisationBilling()
  const data = overview.data
  const refresh = () => { void overview.refetch() }
  const time = (value: string) => new Intl.DateTimeFormat(i18n.resolvedLanguage ?? i18n.language,
    { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value))
  const status = { retry: refresh, refreshing: overview.isFetching }
  return <QueryState query={overview} errorLabel={t('overview.unavailable')} loadingLabel={t('credits.loading')}>
    {() => data && <div className="grid min-w-0 grid-cols-1 gap-8" data-testid="organisation-billing-overview"
      key={`${data.financial_scope.organisation_id}:${data.financial_scope.epoch}:${data.financial_scope.revision}`}>
      <p className="text-sm text-[color:var(--tx2)]" data-testid="billing-mode">
        {t(`overview.${data.financial_scope.mode}`)} · {t('overview.organisation')}
      </p>
      <div className="grid min-w-0 grid-cols-1 gap-8 md:grid-cols-2">
        <OverviewSection title={t('overview.billToday')} section={data.sections.accrued_bill} {...status}>
          {(bill) => <section className="grid content-start gap-2" data-testid="accrued-bill">
            <h2 className="admin-section-heading">{t('overview.billToday')}</h2>
            {bill.totals.length === 0 ? <p>{t('statement.totalUnavailable')}</p>
              : bill.totals.map((total) => <p className="text-[28px] font-semibold tracking-tight" key={total.currency}>
                {total.total_due.display}
              </p>)}
            <p className="text-sm text-[color:var(--tx2)]">{t('overview.asOf', { time: time(bill.as_of) })}</p>
            <p className="text-sm text-[color:var(--tx2)]">{data.sections.accrued_bill.message}</p>
            {bill.lines.length > 0 && <ul className="mt-2 grid gap-2 text-sm">
              {bill.lines.map((line) => <li className="flex justify-between gap-4" key={line.id}>
                <span>{line.label}</span><span>{line.amount.display}</span>
              </li>)}
            </ul>}
          </section>}
        </OverviewSection>
        <OverviewSection title={t('credits.balance')} section={data.sections.credits} {...status}>
          {(credits) => <section className="grid content-start gap-2">
            <h2 className="admin-section-heading">{t('credits.balance')}</h2>
            <p className="text-[28px] font-semibold tracking-tight" data-testid="remaining-credits">
              {credits.spendable_balance.display}
            </p>
            <p className="text-sm text-[color:var(--tx2)]">{t('overview.asOf', { time: time(credits.as_of) })}</p>
            <p className="text-sm text-[color:var(--tx2)]">{data.sections.credits.message}</p>
            {credits.reserved_credits.credits !== '0' && <p className="text-sm text-[color:var(--tx2)]">
              {t('overview.reserved', { amount: credits.reserved_credits.display })}
            </p>}
            {credits.billing_status.settlement_state !== 'current' && <p className="text-sm text-[color:var(--tx2)]" role="status">
              {credits.billing_status.message}
            </p>}
          </section>}
        </OverviewSection>
      </div>
      {data.sections.attention?.state === 'confirmed' && data.sections.attention.data.length > 0 && (
        <Notice data-testid="billing-credit-attention" role="status" tone="warning">
          <ul className="grid gap-1">
            {data.sections.attention.data.map((item) => <li key={item.event_key}>
              {t(`credits.attention.${item.kind}`)}
            </li>)}
          </ul>
        </Notice>
      )}
      <OverviewSection title={t('credits.buyCredits')} section={data.sections.funding} {...status}>
        {(funding) => <Funding data={funding} />}
      </OverviewSection>
      <OverviewSection title={t('statement.yourPlan')} section={data.sections.subscription} {...status}>
        {(subscription) => <UoaBillingSubscriptionControls subscription={subscription} />}
      </OverviewSection>
      <UoaBillingRecurringAddonsPanel financialScope={data.financial_scope} />
      <OverviewSection title={t('overview.history')} section={data.sections.history} {...status}>
        {(history) => <SettingsGroup title={t('overview.history')}>
          <SettingsLinkRow title={t('cycles.view')} to={`/admin/billing/cycles?billing_mode=${data.financial_scope.mode}`} />
          <SettingsLinkRow title={t('invoices.view')} to={`/admin/billing/invoices?billing_mode=${data.financial_scope.mode}`} />
          {history.captured_sources?.filter((source) => source.mode !== data.financial_scope.mode).map((source) => (
            <Fragment key={source.mode}>
              <SettingsLinkRow title={`${t('cycles.view')} · ${t(`overview.${source.mode}`)}`}
                to={`/admin/billing/cycles?billing_mode=${source.mode}`} />
              <SettingsLinkRow title={`${t('invoices.view')} · ${t(`overview.${source.mode}`)}`}
                to={`/admin/billing/invoices?billing_mode=${source.mode}`} />
            </Fragment>
          ))}
        </SettingsGroup>}
      </OverviewSection>
    </div>}
  </QueryState>
}
