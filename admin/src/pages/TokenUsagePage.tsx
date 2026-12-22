import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { UoaOrganisationBillingOverview } from '../components/features/billing/UoaOrganisationBillingOverview'
import { UoaTeamUsageOverview } from '../components/features/billing/UoaTeamUsageOverview'
import { BillingFundingRequest } from '../components/features/billing/BillingFundingRequest'
import { Notice } from '../components/primitives/Notice'
import { billingActionErrorMessage } from '../facades/billing/action-errors'
import { ScreenHeader } from '../components/shared/ScreenHeader'
import { PageBody } from '../components/shared/PageBody'
import { QueryState } from '../components/shared/QueryState'
import { BillingRegionChoice } from '../components/features/billing/BillingRegionChoice'
import { BILLING_REGION_INTENT, useBillingRegion } from '../facades/billing/region'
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
import { RedirectRoute } from '../navigation/RedirectRoute'

/**
 * One organisation billing home. UOA admits current organisation owners/admins;
 * the selected team identifies the actor, never the financial aggregation.
 * Legacy personal addresses reach this same gate and disclose no member finances.
 */
export function useBillingPage() {
  const { t } = useTranslation('billing')
  const { me } = useAuthSession()
  const billingCapability = useUoaBillingCapability()
  const canManage = billingCapability.isSuccess && billingCapability.data.canManageBilling
  const canReadTeam = billingCapability.isSuccess && billingCapability.data.canReadTeamUsage === true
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
  const regionIntent = useConsumedIntent(BILLING_REGION_INTENT, { enabled: canManage })
  const regionFirst = regionIntent.value === 'unset'
  const regionView = useBillingRegion({ enabled: canManage }).data
  return { t, me, billingCapability, canManage, canReadTeam, paymentRefresh, purchaseStatus, needsAttention,
    returnTone, continuePaymentError, returnPath, showReturn, regionFirst, regionView } as const
}

export const BillingPage = () => {
  const { t, me, billingCapability, canManage, canReadTeam, paymentRefresh, purchaseStatus, needsAttention,
    returnTone, continuePaymentError, returnPath, showReturn, regionFirst, regionView } = useBillingPage()
  const regionSection = !regionView?.region && <BillingRegionChoice title={t('region.title')} unsetNotice={regionFirst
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
      <ScreenHeader title={t(canReadTeam ? 'teamUsage.title' : 'page.creditsAndBillingTitle')} />

      <PageBody>
        <QueryState query={billingCapability} errorLabel={t('recovery.unavailable')} loadingLabel={t('credits.loading')}>
          {() => canManage ? <>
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
          {regionSection}
          {regionView?.region && <p className="mb-4 text-sm text-[color:var(--tx2)]" data-testid="billing-region">
            {t('region.title')}: {t(`region.names.${regionView.region}`)} · {regionView.currency}
          </p>}
          <UoaOrganisationBillingOverview />
          </> : canReadTeam ? <UoaTeamUsageOverview /> : <div className="grid justify-items-start gap-3">
            <p role="alert">{t('overview.managerOnly')}</p>
            <BillingFundingRequest primary />
          </div>}
        </QueryState>
      </PageBody>
    </section>
  )
}

/** Retained deep links use the organisation home and its current manager gate. */
export const PersonalUsagePage = () => <RedirectRoute to="/admin/billing" />
