import { useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { UoaBillingCreditsPanel } from '../components/features/billing/UoaBillingCreditsPanel'
import { UoaBillingRecurringAddonsPanel } from '../components/features/billing/UoaBillingRecurringAddonsPanel'
import {
  UoaBillingPlanSummary,
  UoaBillingStatementPanel,
} from '../components/features/billing/UoaBillingStatementPanel'
import { Notice } from '../components/primitives/Notice'
import { ScreenHeader } from '../components/shared/ScreenHeader'
import {
  parseUoaBillingCheckoutReturn,
  UOA_BILLING_CHECKOUT_RETURN_PARAMETER,
} from '../facades/billing/checkout-return'
import {
  billingCreditsKey,
  billingRecurringAddonsKey,
  billingStatementKey,
  useUoaBillingCapability,
} from '../facades/billing/hooks'
import { useConsumedIntent } from '../navigation/intent'
import { useAuthSession } from '../providers/AuthSessionProvider'

/**
 * The billing service's own page for this organisation, at two addresses: Admin ›
 * Credits and billing for the people who manage billing, and Your settings ›
 * Usage for everyone else. The service decides the projection each reader gets
 * — a member sees their own usage and the team totals — so the screen is one
 * component and only its name changes. Local telemetry is never rendered here
 * (Admin › Usage and limits is that).
 */
const CreditsScreen = ({ eyebrowKey, titleKey }: { eyebrowKey: string; titleKey: string }) => {
  const { t } = useTranslation('billing')
  const { me } = useAuthSession()
  const billingCapability = useUoaBillingCapability()
  const queryClient = useQueryClient()
  const refreshedCheckoutSerial = useRef(0)
  const canReadStatement = billingCapability.data?.canReadStatement === true
  // The prototype's two-view navigation ("Usage & billing" ↔ "Statement")
  // mapped onto this one route: both views read the same real queries, this
  // just changes which panels are on screen.
  const [view, setView] = useState<'statement' | 'usage'>('usage')
  // UOA sends the person back here with the outcome; it is a consumed intent
  // (docs/navigation/overview.md §8), so the notice shows for this visit and a
  // refresh or Back lands on the plain address without re-announcing it.
  const checkoutIntent = useConsumedIntent(UOA_BILLING_CHECKOUT_RETURN_PARAMETER)
  const checkoutReturn = parseUoaBillingCheckoutReturn(checkoutIntent.value)
  const checkoutNotice = checkoutReturn
    ? {
      title: t('checkout.title'),
      message: checkoutReturn === 'checkout_cancelled'
        ? t('checkout.cancelled') : t('checkout.complete'),
    }
    : null

  useEffect(() => {
    if (
      !checkoutReturn
      || refreshedCheckoutSerial.current === checkoutIntent.serial
    ) {
      return
    }
    refreshedCheckoutSerial.current = checkoutIntent.serial
    const scope = billingCapability.data?.scope
    if (!scope) return
    for (const queryKey of [
      billingCreditsKey(scope),
      billingRecurringAddonsKey(scope),
      ...(canReadStatement ? [billingStatementKey(scope)] : []),
    ]) {
      void queryClient.refetchQueries({
        exact: true,
        queryKey,
        type: 'all',
      })
    }
  }, [billingCapability.data?.scope, canReadStatement, checkoutIntent.serial, checkoutReturn, queryClient])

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

      <div className="min-h-0 flex-1 overflow-y-auto px-10 py-9">
        {/* The prototype reads as a single dense column, not the admin's
            usual edge-to-edge body — this page caps its own content width
            rather than using the shared full-width `PageBody`. */}
        <div className="mx-auto grid w-full max-w-[1040px] gap-8">
          {checkoutNotice && (
            <div data-testid="uoa-billing-checkout-return">
              <Notice padding="lg" role="status" tone="info">
                <div className="font-semibold text-[color:var(--tx)]">
                  {checkoutNotice.title}
                </div>
                <p className="mt-1 text-sm">
                  {checkoutNotice.message}
                </p>
              </Notice>
            </div>
          )}
          {view === 'usage' ? (
            <>
              <UoaBillingCreditsPanel
                onViewStatement={canReadStatement ? () => setView('statement') : undefined}
              />
              {canReadStatement && <UoaBillingPlanSummary />}
              {canReadStatement && (
                <Link className="w-fit text-sm font-semibold text-[color:var(--lnk)] hover:underline"
                  to="/admin/billing/cycles">{t('cycles.view')}</Link>
              )}
              {canReadStatement && (
                <Link className="w-fit text-sm font-semibold text-[color:var(--lnk)] hover:underline"
                  to="/admin/billing/invoices">{t('invoices.view')}</Link>
              )}
              <UoaBillingRecurringAddonsPanel />
            </>
          ) : (
            canReadStatement && <UoaBillingStatementPanel />
          )}
        </div>
      </div>
    </section>
  )
}

/** Admin › Credits and billing — where a billing checkout returns. */
export const BillingPage = () => <CreditsScreen eyebrowKey="page.organisationEyebrow" titleKey="page.creditsAndBillingTitle" />

/** Your settings › Usage — the member's projection of the same page. */
export const PersonalUsagePage = () => <CreditsScreen eyebrowKey="page.yourSettingsEyebrow" titleKey="page.usageTitle" />
