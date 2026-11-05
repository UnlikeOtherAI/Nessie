import {
  useCallback,
  useState,
} from 'react'
import { useTranslation } from 'react-i18next'
import type {
  BillingCancellationConfirmationV1,
  BillingCancellationPreviewV1,
  BillingCancellationSelection,
  BillingStatementAction,
} from '@unlikeotherai/billing-statement-protocol'
import {
  useUoaBillingCancellationConfirm,
  useUoaBillingCancellationPreview,
  useUoaBillingHostedAction,
  useUoaBillingStatement,
} from '../../../facades/billing/hooks'
import { billingActionErrorMessage } from '../../../facades/billing/action-errors'
import { isAppStoreApp } from '../../../lib/app-store-app'
import { Card } from '../../shared/Card'
import { SectionLabel } from '../../primitives/SectionLabel'
import { Pill } from '../../primitives/Pill'
import { QueryState } from '../../shared/QueryState'
import { FormField } from '../../shared/FormField'
import { Dialog } from '../../shared/Dialog'
import { Input } from '../../shared/FormControls'
import { UoaBillingCancellationDialog } from './UoaBillingCancellationDialog'
import { UoaBillingStatementDetails } from './UoaBillingStatementDetails'

const fixedSeats = (plan: { monthly_subscription: { charge_basis: string; seat_policy: string | null } }) =>
  plan.monthly_subscription.charge_basis === 'per_seat'
    && plan.monthly_subscription.seat_policy === 'fixed'

const validFixedSeatQuantity = (value: string): number | null => {
  const quantity = value ? Number(value) : NaN
  return Number.isSafeInteger(quantity) && quantity >= 1 && quantity <= 1_000_000
    ? quantity : null
}

const actionButtonClass = (
  action: BillingStatementAction,
): string =>
  action.id === 'upgrade'
    ? 'admin-button admin-button-primary admin-button-compact'
    : 'admin-button admin-button-secondary admin-button-compact'

// Changing plan and the hosted payment portal are purchases; an App Store app
// keeps only cancelling, which buys nothing.
const visibleActions = (actions: BillingStatementAction[]): BillingStatementAction[] =>
  isAppStoreApp() ? actions.filter((action) => action.id === 'cancel') : actions

/**
 * The "Your plan" box, on the usage view. Reads the same
 * `useUoaBillingStatement()` query `UoaBillingStatementPanel` uses (same
 * cache key, so switching between the usage and statement views never
 * double-fetches). Its one action is the billing service's own `upgrade`,
 * under the label the service gives it.
 */
export const UoaBillingPlanSummary = ({ onboardingCurrency }: { onboardingCurrency?: string | null }) => {
  const { t } = useTranslation('billing')
  const statement = useUoaBillingStatement()
  const hostedAction = useUoaBillingHostedAction()
  const [seatQuantity, setSeatQuantity] = useState('')
  const [dismissed, setDismissed] = useState(false)
  const [seatError, setSeatError] = useState(false)
  const data = statement.data
  const upgrade = data && visibleActions(data.actions).find((action) => action.id === 'upgrade')

  if (onboardingCurrency && statement.isError && !isAppStoreApp()) return (
    <div role="alert" data-testid="billing-setup-unavailable">
      <QueryState errorLabel={t('statement.unavailable')} loadingLabel={t('statement.loading')} query={statement}>
        {() => null}
      </QueryState>
    </div>
  )
  if (statement.isLoading || statement.isError || !data) return null

  const runUpgrade = () => {
    if (!upgrade?.enabled) return
    const quantity = fixedSeats(data.plan) ? validFixedSeatQuantity(seatQuantity) : null
    if (fixedSeats(data.plan) && quantity === null) { setSeatError(true); return }
    setSeatError(false)
    hostedAction.mutate(quantity !== null
      ? { id: 'upgrade', fixedSeatQuantity: quantity } : 'upgrade')
  }

  const terms = data.plan.monthly_subscription
  const showSetup = Boolean(onboardingCurrency && !dismissed && !isAppStoreApp() &&
    !data.subscription && data.plan.collection_mode === 'stripe' &&
    terms.currency === onboardingCurrency && terms.seat_policy === 'automatic' &&
    terms.charge_basis === 'per_seat' && BigInt(terms.amount_minor) > 0n)
  return (
    <section data-testid="uoa-billing-plan-summary">
      <Dialog open={showSetup} onClose={() => setDismissed(true)} title={t('seatSetup.title')}>
        <div className="grid gap-4">
          <p>{t('seatSetup.terms', { price: terms.display })}</p>
          {data.plan.usage_payment_mode === 'prepaid' && <p>{t('seatSetup.credits')}</p>}
          {upgrade?.enabled ? (
            <button type="button" className="admin-button admin-button-primary justify-self-start"
              onClick={runUpgrade} disabled={hostedAction.isPending}>{t('seatSetup.register')}</button>
          ) : <p role="alert">{upgrade?.disabled_reason ?? t('seatSetup.unavailable')}</p>}
          {hostedAction.isError && <p role="alert">{billingActionErrorMessage(hostedAction.error)}</p>}
        </div>
      </Dialog>
      <SectionLabel as="h2" className="admin-section-heading mb-3" size="sm">{t('statement.yourPlan')}</SectionLabel>
      <Card className="flex min-w-0 flex-wrap items-center justify-between gap-4">
        <div>
          <div className="text-xl font-semibold tracking-tight text-[color:var(--tx)]">
            {data.plan.display_name}
          </div>
          <div className="mt-1 text-[color:var(--tx2)]">
            {t(data.plan.monthly_subscription.amount_role === 'per_seat_unit'
              ? 'statement.planTermsPerSeat' : 'statement.planTerms', {
              monthly: data.plan.monthly_subscription.display,
            })}
          </div>
        </div>
        {upgrade && (
          <div className="flex min-w-0 flex-wrap items-center gap-3">
            {fixedSeats(data.plan) && <FormField
              className="text-sm font-medium"
              error={seatError ? t('statement.fixedSeatsError') : undefined}
              label={t('statement.fixedSeatsLabel')}
              required
            >
              <Input className="mt-1 block max-w-32"
                type="number" min={1} max={1000000} step={1}
                value={seatQuantity} onChange={(event) => {
                  setSeatQuantity(event.target.value)
                  setSeatError(false)
                }} />
            </FormField>}
            <button
              className="admin-button admin-button-primary"
              disabled={!upgrade.enabled || hostedAction.isPending}
              onClick={runUpgrade}
              title={upgrade.disabled_reason ?? undefined}
              type="button"
            >
              {upgrade.label}
            </button>
          </div>
        )}
      </Card>
      {hostedAction.error instanceof Error && (
        <div className="mt-3 text-xs text-[color:var(--danger-text)]">
          {billingActionErrorMessage(hostedAction.error)}
        </div>
      )}
    </section>
  )
}

export const UoaBillingStatementPanel = () => {
  const { t } = useTranslation('billing')
  const statement = useUoaBillingStatement()
  const hostedAction = useUoaBillingHostedAction()
  const [seatQuantity, setSeatQuantity] = useState('')
  const [seatError, setSeatError] = useState(false)
  const previewAction = useUoaBillingCancellationPreview()
  const confirmAction = useUoaBillingCancellationConfirm()
  const [preview, setPreview] =
    useState<BillingCancellationPreviewV1 | null>(null)
  const [confirmation, setConfirmation] =
    useState<BillingCancellationConfirmationV1 | null>(null)
  const confirmationPending = confirmAction.isPending
  const resetConfirmation = confirmAction.reset

  const closeDialog = useCallback(() => {
    if (confirmationPending) return
    setPreview(null)
    setConfirmation(null)
    resetConfirmation()
  }, [confirmationPending, resetConfirmation])

  const runAction = async (action: BillingStatementAction) => {
    if (!action.enabled) return
    if (action.id === 'cancel') {
      const result = await previewAction.mutateAsync()
      setConfirmation(null)
      setPreview(result)
      return
    }
    const quantity = action.id === 'upgrade' && data && fixedSeats(data.plan)
      ? validFixedSeatQuantity(seatQuantity) : null
    if (action.id === 'upgrade' && data && fixedSeats(data.plan) && quantity === null) {
      setSeatError(true)
      return
    }
    setSeatError(false)
    await hostedAction.mutateAsync(quantity !== null
      ? { id: 'upgrade', fixedSeatQuantity: quantity } : action.id)
  }

  const confirmCancellation = async (
    selection: BillingCancellationSelection | null,
  ) => {
    if (!preview) return
    const result = await confirmAction.mutateAsync({
      preview_token: preview.preview_token,
      idempotency_key: preview.confirm_action.idempotency_key,
      selection,
    })
    setConfirmation(result)
  }

  const data = statement.data
  const actionError =
    billingActionErrorMessage(hostedAction.error)
    ?? billingActionErrorMessage(previewAction.error)
  const actionPending =
    hostedAction.isPending
    || previewAction.isPending
    || confirmationPending
  const primaryTotal = data && data.totals.length === 1 ? data.totals[0] : null

  return (
    <section data-testid="uoa-billing-statement" className="grid min-w-0 grid-cols-1 gap-8">
      <div>
        <div className="flex flex-wrap items-start justify-end gap-4">
          {data && (
            <Pill tone="outline">
              {data.period.key} · {t(`statement.period.${data.period.state}`)}
            </Pill>
          )}
        </div>

        <QueryState
          className="mt-4 py-6"
          errorLabel={t('statement.unavailable')}
          loadingLabel={t('statement.loading')}
          query={statement}
        >
          {() => data && (
            <>
              <div className="mt-5 flex flex-wrap items-end justify-between gap-4">
                <div>
                  <div className="text-[color:var(--tx2)]">{t('statement.totalDue')}</div>
                  <div className="mt-1 text-2xl font-semibold tracking-tight text-[color:var(--tx)]">
                    {primaryTotal?.total_due.display
                      ?? (data.totals.length > 0 ? t('statement.currencyTotals', { count: data.totals.length }) : t('statement.totalUnavailable'))}
                  </div>
                </div>
                {primaryTotal && (
                  <div className="text-right text-sm text-[color:var(--tx2)]">
                    {t('statement.chargesBreakdown', { monthly: primaryTotal.monthly.display, usage: primaryTotal.usage.display, addons: primaryTotal.add_ons.display, credits: primaryTotal.credits.display })}
                  </div>
                )}
              </div>

              {data.totals.length > 1 && (
                <ul className="mt-4 grid gap-2 sm:grid-cols-2">
                  {data.totals.map((total) => (
                    <li className="text-sm text-[color:var(--tx2)]" key={total.currency}>
                      <span className="font-medium text-[color:var(--tx)]">
                        {t('statement.amountDue', { amount: total.total_due.display })}
                      </span>{' '}
                      — {t('statement.chargesBreakdown', { monthly: total.monthly.display, usage: total.usage.display, addons: total.add_ons.display, credits: total.credits.display })}
                    </li>
                  ))}
                </ul>
              )}

              <div className="mt-5 grid gap-6 border-t border-[color:var(--sep)] pt-5 sm:grid-cols-3">
                <div>
                  <div className="text-sm text-[color:var(--tx2)]">{t('statement.plan')}</div>
                  <div className="mt-0.5 font-medium text-[color:var(--tx)]">{data.plan.display_name}</div>
                </div>
                <div>
                  <div className="text-sm text-[color:var(--tx2)]">{t('statement.monthly')}</div>
                  <div className="mt-0.5 font-medium text-[color:var(--tx)]">{data.plan.monthly_subscription.display}</div>
                  <div className="mt-0.5 text-sm text-[color:var(--tx2)]">{t(data.plan.assignment.scope === 'team' ? 'statement.teamAssignment' : 'statement.organisationAssignment')}</div>
                </div>
                <div>
                  <div className="text-sm text-[color:var(--tx2)]">{t('statement.subscription')}</div>
                  <div className="mt-0.5 font-medium text-[color:var(--tx)]">{data.subscription?.display_status ?? t('statement.notSubscribed')}</div>
                  {data.subscription?.cancel_at_period_end && (
                    <div className="mt-0.5 text-sm text-[color:var(--tx2)]">
                      {t('statement.cancellationScheduled')}
                    </div>
                  )}
                </div>
              </div>

              <UoaBillingStatementDetails statement={data} />

              {visibleActions(data.actions).length > 0 && <div className="mt-8">
                <SectionLabel as="h2" className="mb-1" size="sm">{t('statement.actions')}</SectionLabel>
                <ul className="divide-y divide-[color:var(--sep)]">
                  {visibleActions(data.actions).map((action) => (
                    <li className="flex flex-wrap items-center justify-between gap-3 py-3.5" key={action.id}>
                      <div className="min-w-0">
                        <div className="font-medium text-[color:var(--tx)]">{action.label}</div>
                        <div className="mt-0.5 text-sm text-[color:var(--tx2)]">
                          {action.description}
                          {!action.enabled && action.disabled_reason && (
                            <span className="text-[color:var(--tx3)]"> — {action.disabled_reason}</span>
                          )}
                        </div>
                      </div>
                      {action.id === 'upgrade' && data && fixedSeats(data.plan) && action.enabled && (
                        <FormField
                          className="text-sm font-medium"
                          error={seatError ? t('statement.fixedSeatsError') : undefined}
                          label={t('statement.fixedSeatsLabel')}
                          required
                        >
                          <Input className="mt-1 block max-w-32"
                            type="number" min={1} max={1000000} step={1}
                            value={seatQuantity} onChange={(event) => {
                              setSeatQuantity(event.target.value)
                              setSeatError(false)
                            }} />
                        </FormField>
                      )}
                      <button
                        className={actionButtonClass(action)}
                        data-testid={`uoa-billing-action-${action.id}`}
                        disabled={!action.enabled || actionPending}
                        onClick={() => {
                          void runAction(action)
                        }}
                        type="button"
                      >
                        {action.label}
                      </button>
                    </li>
                  ))}
                </ul>
              </div>}
            </>
          )}
        </QueryState>

        {actionError && (
          <div className="mt-4 text-sm text-[color:var(--danger-text)]">
            {actionError}
          </div>
        )}
      </div>

      {(preview || confirmation) && (
        <UoaBillingCancellationDialog
          confirmation={confirmation}
          error={billingActionErrorMessage(confirmAction.error)}
          onClose={closeDialog}
          onConfirm={(selection) => {
            void confirmCancellation(selection)
          }}
          pending={confirmationPending}
          preview={preview}
        />
      )}
    </section>
  )
}
