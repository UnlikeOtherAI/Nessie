import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { UoaBillingCreditsPanel } from '../components/features/billing/UoaBillingCreditsPanel'
import { UoaBillingRecurringAddonsPanel } from '../components/features/billing/UoaBillingRecurringAddonsPanel'
import {
  UoaBillingPlanSummary,
  UoaBillingStatementPanel,
} from '../components/features/billing/UoaBillingStatementPanel'
import { Notice } from '../components/primitives/Notice'
import { billingActionErrorMessage } from '../facades/billing/action-errors'
import { ScreenHeader } from '../components/shared/ScreenHeader'
import { PageBody } from '../components/shared/PageBody'
import { QueryState } from '../components/shared/QueryState'
import { BillingRegionChoice } from '../components/features/billing/BillingRegionChoice'
import { BILLING_REGION_INTENT, useBillingRegion } from '../facades/billing/region'
import { SettingsGroup, SettingsLinkRow } from '../components/shared/SettingsRows'
import { clearBillingReturn, readBillingReturn } from '../navigation/billing-return'
import { useBillingReturnRefresh } from '../facades/billing/useBillingReturnRefresh'
import {
  parseUoaBillingCheckoutReturn,
  UOA_BILLING_CHECKOUT_RETURN_PARAMETER,
} from '../facades/billing/checkout-return'
import {
  useUoaBillingCapability,
} from '../facades/billing/hooks'
import { useConsumedIntent } from '../navigation/intent'
import { useAuthSession } from '../providers/AuthSessionProvider'
import { isAppStoreApp } from '../lib/app-store-app'

/**
 * The billing service's own page for this organisation, at two addresses: Admin ›
 * Credits and billing for the people who manage billing, and Your settings ›
 * Usage for everyone else. The service decides the projection each reader gets
 * — a member sees their own usage and the team totals — so the screen is one
 * component and only its name changes. Local telemetry is never rendered here
 * (Admin › Usage and limits is that).
 */
const CreditsScreen = ({ eyebrowKey, titleKey, region = false }: {
  eyebrowKey: string; titleKey: string
  /** The organisation's billing region: the organisation's page shows it, the member's projection does not. */
  region?: boolean
}) => {
  const { t } = useTranslation('billing')
  const { me } = useAuthSession()
  const billingCapability = useUoaBillingCapability()
  const canReadStatement = billingCapability.data?.canReadStatement === true
  // The prototype's two-view navigation ("Usage & billing" ↔ "Statement")
  // mapped onto this one route: both views read the same real queries, this
  // just changes which panels are on screen.
  const [view, setView] = useState<'statement' | 'usage'>('usage')
  // A return from UOA prompts verification; its URL does not prove payment. The intent
  // (docs/navigation/overview.md §8), so the notice shows for this visit and a
  // refresh or Back lands on the plain address without re-announcing it.
  const checkoutIntent = useConsumedIntent(UOA_BILLING_CHECKOUT_RETURN_PARAMETER)
  const checkoutReturn = parseUoaBillingCheckoutReturn(checkoutIntent.value)
  const paymentRefresh = useBillingReturnRefresh(checkoutReturn ? checkoutIntent.serial : null)
  const purchaseStatus = paymentRefresh.purchaseStatus
  const needsAttention = paymentRefresh.status === 'failed'
    || paymentRefresh.status === 'purchaseProjectionRefreshFailed'
    || (purchaseStatus && ['requires_action', 'failed', 'expired', 'needs_review'].includes(purchaseStatus.state))
  const returnTone = needsAttention ? 'warning' : purchaseStatus?.state === 'succeeded' ? 'success' : 'info'
  const continuePaymentError = billingActionErrorMessage(paymentRefresh.continuePaymentError)
  const returnPath = readBillingReturn()
  const showReturn = checkoutReturn !== null || paymentRefresh.status !== 'idle'
  // A new organisation whose region could not be set as it was created lands here once with this intent: the
  // region comes first, under an alert saying why until it is chosen.
  const regionIntent = useConsumedIntent(BILLING_REGION_INTENT, { enabled: region })
  const regionFirst = region && regionIntent.value === 'unset'
  // Once chosen, the region is no longer a section: its currency sits beside the balance.
  const regionView = useBillingRegion({ enabled: region }).data
  const billedIn = region && regionView?.region ? regionView.currency : null
  const regionSection = region && <BillingRegionChoice title={t('region.title')} unsetNotice={regionFirst
    ? <Notice padding="lg" role="alert" tone="warning">
      <div className="font-semibold text-[color:var(--tx)]">{t('region.unsetTitle')}</div>
      <p className="mt-1 text-sm">{t('region.unsetBody')}</p>
    </Notice> : undefined} />

  if (!me) {
    return (
      <section className="flex h-full items-center justify-center text-[color:var(--tx3)]">
        {t('signInRequired')}
      </section>
    )
  }

  return (
    <section className="flex h-full min-h-0 flex-col">
      <ScreenHeader
        flowOwnsBack={view === 'statement'}
        onBack={view === 'statement' ? () => setView('usage') : undefined}
        eyebrow={view === 'statement' ? t(titleKey) : t(eyebrowKey)}
        title={view === 'statement' ? t('statement.title') : t(titleKey)}
      />

      <PageBody>
        <QueryState query={billingCapability} errorLabel={t('recovery.unavailable')} loadingLabel={t('credits.loading')}>
          {() => billingCapability.data && <>
          {showReturn && (
            <div data-testid="uoa-billing-checkout-return">
              <Notice padding="lg" role={needsAttention ? 'alert' : 'status'} tone={returnTone}>
                <div className="font-semibold text-[color:var(--tx)]">
                  {purchaseStatus?.title ?? t('checkout.title')}
                </div>
                <p className="mt-1 text-sm">
                  {purchaseStatus?.message ?? t(paymentRefresh.status === 'failed' ? 'checkout.refreshFailed'
                    : paymentRefresh.status === 'refreshed' ? 'checkout.refreshed' : 'checkout.refreshing')}
                </p>
                {purchaseStatus && (paymentRefresh.status === 'failed'
                  || paymentRefresh.status === 'purchaseProjectionRefreshFailed') && (
                  <p className="mt-1 text-sm">{t(paymentRefresh.status === 'purchaseProjectionRefreshFailed'
                    ? 'checkout.detailsRefreshFailed' : 'checkout.refreshFailed')}</p>
                )}
                <div className="mt-3 flex flex-wrap gap-2">
                  {/* An App Store app sells nothing, so it never resumes a payment either. */}
                  {paymentRefresh.canContinuePayment && !isAppStoreApp() && (
                    <button className="admin-button admin-button-primary" type="button"
                      disabled={paymentRefresh.continuePaymentPending}
                      onClick={() => { void paymentRefresh.continuePayment() }}>
                      {t('checkout.continuePayment')}
                    </button>
                  )}
                  <button className="admin-button admin-button-secondary" type="button"
                    disabled={paymentRefresh.status === 'refreshing'} onClick={paymentRefresh.refresh}>
                    {t('checkout.refresh')}
                  </button>
                </div>
                {continuePaymentError && (
                  <p className="mt-2 text-sm text-[color:var(--danger-text)]" role="alert">
                    {continuePaymentError}
                  </p>
                )}
              </Notice>
            </div>
          )}
          {returnPath && (
            <Link className="admin-button admin-button-secondary justify-self-start"
              to={returnPath} onClick={clearBillingReturn}>{t('recovery.back')}</Link>
          )}
          {view === 'usage' ? (
            <>
              {regionFirst && regionSection}
              {/* The prototype's order: balance, then the plan and what is
                  subscribed, then where the credits went, then the paperwork. */}
              <UoaBillingCreditsPanel
                afterBalance={(
                  <>
                    {canReadStatement && <UoaBillingPlanSummary />}
                    <UoaBillingRecurringAddonsPanel />
                  </>
                )}
                billedIn={billedIn}
                onViewStatement={canReadStatement ? () => setView('statement') : undefined}
              />
              {!regionFirst && regionSection}
              {canReadStatement && (
                <SettingsGroup title={t('invoices.title')}>
                  <SettingsLinkRow title={t('cycles.view')} to="/admin/billing/cycles" />
                  <SettingsLinkRow title={t('invoices.view')} to="/admin/billing/invoices" />
                </SettingsGroup>
              )}
            </>
          ) : (
            canReadStatement && <UoaBillingStatementPanel />
          )}
          </>}
        </QueryState>
      </PageBody>
    </section>
  )
}

/** Admin › Credits and billing — where a billing checkout returns. */
export const BillingPage = () => <CreditsScreen eyebrowKey="page.organisationEyebrow" titleKey="page.creditsAndBillingTitle"
  region />

/** Your settings › Usage — the member's projection of the same page. */
export const PersonalUsagePage = () => <CreditsScreen eyebrowKey="page.yourSettingsEyebrow" titleKey="page.usageTitle" />
