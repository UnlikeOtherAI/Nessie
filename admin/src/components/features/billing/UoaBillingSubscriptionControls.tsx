import type { OrganisationCancellationPreview, OrganisationCancellationConfirmation } from '../../../facades/billing/organisation-types'
import { useCallback, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { BillingCancellationSelection, BillingOrganisationSubscriptionV1 } from '@unlikeotherai/billing-statement-protocol'
import { useUoaBillingCancellationConfirm, useUoaBillingCancellationPreview,
  useUoaBillingHostedAction } from '../../../facades/billing/hooks'
import { billingActionErrorMessage } from '../../../facades/billing/action-errors'
import { isAppStoreApp } from '../../../lib/app-store-app'
import { Dialog } from '../../shared/Dialog'
import { Notice } from '../../primitives/Notice'
import { FormField } from '../../shared/FormField'
import { Input } from '../../shared/FormControls'
import { UoaBillingCancellationDialog } from './UoaBillingCancellationDialog'

/** One owner for plan actions, whether displayed with an overview or a detailed statement. */
export const UoaBillingSubscriptionControls = ({ subscription: data, summary = false, onboardingCurrency }: {
  subscription: BillingOrganisationSubscriptionV1
  summary?: boolean
  onboardingCurrency?: string | null
}) => {
  const { t } = useTranslation('billing')
  const hosted = useUoaBillingHostedAction()
  const previewAction = useUoaBillingCancellationPreview()
  const confirmAction = useUoaBillingCancellationConfirm()
  const [setupDismissed, setSetupDismissed] = useState(false)
  const [seats, setSeats] = useState('')
  const [seatError, setSeatError] = useState(false)
  const [invalidAction, setInvalidAction] = useState(false)
  const [preview, setPreview] = useState<OrganisationCancellationPreview | null>(null)
  const [confirmation, setConfirmation] = useState<OrganisationCancellationConfirmation | null>(null)
  const resetConfirmation = confirmAction.reset
  const confirmationPending = confirmAction.isPending
  const close = useCallback(() => {
    if (confirmationPending) return
    setPreview(null)
    setConfirmation(null)
    resetConfirmation()
  }, [confirmationPending, resetConfirmation])
  const fixedSeats = data.plan.monthly_subscription.charge_basis === 'per_seat'
    && data.plan.monthly_subscription.seat_policy === 'fixed'
  const actions = data.actions.filter((action) => (!summary || action.id === 'upgrade')
    && (!isAppStoreApp() || action.id === 'cancel'))
  const run = async (action: BillingOrganisationSubscriptionV1['actions'][number]) => {
    if (!action.enabled) return
    const context = action.request.body.billing_context
    if (context !== undefined && typeof context !== 'string') { setInvalidAction(true); return }
    setInvalidAction(false)
    if (action.id === 'cancel') {
      setConfirmation(null)
      setPreview(await previewAction.mutateAsync({ billing_context: context }))
      return
    }
    const quantity = seats ? Number(seats) : NaN
    if (action.id === 'upgrade' && fixedSeats
      && (!Number.isSafeInteger(quantity) || quantity < 1 || quantity > 1_000_000)) {
      setSeatError(true)
      return
    }
    setSeatError(false)
    await hosted.mutateAsync({ id: action.id,
      fixedSeatQuantity: action.id === 'upgrade' && fixedSeats ? quantity : undefined,
      billing_context: context })
  }
  const confirm = async (selection: BillingCancellationSelection | null) => {
    if (!preview) return
    setConfirmation(await confirmAction.mutateAsync({ preview_token: preview.preview_token,
      idempotency_key: preview.confirm_action.idempotency_key, selection }))
  }
  const error = (invalidAction ? t('statement.actionError') : null)
    ?? billingActionErrorMessage(hosted.error) ?? billingActionErrorMessage(previewAction.error)
  const terms = data.plan.monthly_subscription
  const setupRequired = Boolean(onboardingCurrency && !isAppStoreApp() && !data.subscription
    && data.plan.collection_mode === 'stripe' && terms.currency === onboardingCurrency
    && terms.seat_policy === 'automatic' && terms.charge_basis === 'per_seat' && BigInt(terms.amount_minor) > 0n)
  const upgrade = actions.find((action) => action.id === 'upgrade')
  const pending = hosted.isPending || previewAction.isPending || confirmationPending
  const setupContent = <div className="grid gap-4">
    <p>{t('seatSetup.terms', { price: terms.display })}</p>
    {data.plan.usage_payment_mode === 'prepaid' && <p>{t('seatSetup.credits')}</p>}
    {upgrade?.enabled ? <button className="admin-button admin-button-primary justify-self-start" type="button"
      onClick={() => { void run(upgrade).catch(() => undefined) }} disabled={pending}>{t('seatSetup.register')}</button>
      : <p role="alert">{upgrade?.disabled_reason ?? t('seatSetup.unavailable')}</p>}
    {error && <p role="alert">{error}</p>}
  </div>
  return <section data-testid="uoa-billing-plan-summary" className="grid gap-4">
    {setupRequired && <Dialog open={!setupDismissed} onClose={() => setSetupDismissed(true)} title={t('seatSetup.title')}>
      {setupContent}
    </Dialog>}
    {setupRequired && setupDismissed && <Notice tone="warning" role="status">{setupContent}</Notice>}
    <div>
      <h2 className="admin-section-heading">{t('statement.yourPlan')}</h2>
      <p className="mt-2 text-xl font-semibold">{data.plan.display_name}</p>
      <p className="mt-1 text-sm text-[color:var(--tx2)]">
        {t(data.plan.monthly_subscription.amount_role === 'per_seat_unit'
          ? 'statement.planTermsPerSeat' : 'statement.planTerms', {
          monthly: data.plan.monthly_subscription.display,
        })}
      </p>
      {!summary && <p className="mt-1 text-sm text-[color:var(--tx2)]">
        {data.subscription?.display_status ?? t('statement.notSubscribed')}
      </p>}
    </div>
    {fixedSeats && actions.some((action) => action.id === 'upgrade') && <FormField
      className="text-sm font-medium" label={t('statement.fixedSeatsLabel')}
      error={seatError ? t('statement.fixedSeatsError') : undefined} required>
      <Input className="mt-1 block max-w-32" type="number" min={1} max={1000000} step={1}
        value={seats} onChange={(event) => { setSeats(event.target.value); setSeatError(false) }} />
    </FormField>}
    <div className="flex flex-wrap gap-3">
      {actions.map((action) => <div key={action.id} className="grid gap-1">
        <button className={`admin-button ${action.id === 'upgrade' ? 'admin-button-primary' : 'admin-button-secondary'}`}
          data-testid={`uoa-billing-action-${action.id}`} disabled={!action.enabled || pending}
          onClick={() => { void run(action).catch(() => undefined) }} type="button">
          {action.label}
        </button>
        {!action.enabled && action.disabled_reason && <p className="text-sm text-[color:var(--tx2)]">
          {action.disabled_reason}
        </p>}
      </div>)}
    </div>
    {error && <p className="text-sm text-[color:var(--danger-text)]" role="alert">{error}</p>}
    {(preview || confirmation) && <UoaBillingCancellationDialog preview={preview} confirmation={confirmation}
      error={billingActionErrorMessage(confirmAction.error)} onClose={close} pending={confirmationPending}
      onConfirm={(selection) => { void confirm(selection).catch(() => undefined) }} />}
  </section>
}
