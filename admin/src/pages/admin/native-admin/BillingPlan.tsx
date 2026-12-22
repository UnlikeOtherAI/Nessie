import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type {
  BillingCancellationSelection, BillingOrganisationOverviewV1, BillingOrganisationSubscriptionV1,
} from '@unlikeotherai/billing-statement-protocol'
import { useSubscription } from '../../../components/features/billing/UoaBillingSubscriptionControls'
import { useRecurringAddons } from '../../../components/features/billing/UoaBillingRecurringAddonsPanel'
import { billingActionErrorMessage } from '../../../facades/billing/action-errors'
import type { AdminItem, AdminSheet } from '../../../lib/native-admin-presentation'
import type { AccountFrame } from './AccountSection'
import { AdminContent, useAdminList } from './AdminContent'

type Props = { frame: AccountFrame; data: BillingOrganisationOverviewV1 }
type Plan = ReturnType<typeof useSubscription>

export function BillingPlan({ frame, data }: Props) {
  const subscription = data.sections.subscription
  if (subscription.state !== 'confirmed') return <Addons frame={frame} data={data} />
  return <Subscription frame={frame} data={data} offer={subscription.data} />
}

function Subscription({ frame, data, offer }: Props & { offer: BillingOrganisationSubscriptionV1 }) {
  const plan = useSubscription(offer)
  const { t, seats, setSeats, seatError, setSeatError, fixedSeats, actions, pending, run, error } = plan
  const monthly = offer.plan.monthly_subscription
  const items: AdminItem[] = [...frame.items, { id: 'plan', kind: 'row', label: t('statement.yourPlan'),
    detail: offer.plan.display_name + ' · ' + (offer.subscription?.display_status ?? t('statement.notSubscribed')),
    meta: t(monthly.amount_role === 'per_seat_unit' ? 'statement.planTermsPerSeat' : 'statement.planTerms',
      { monthly: monthly.display }) }]
  if (fixedSeats && actions.some(action => action.id === 'upgrade')) items.push({
    id: 'seats', kind: 'field', form: 'upgrade', required: true, label: t('statement.fixedSeatsLabel'), value: seats,
    error: seatError ? t('statement.fixedSeatsError') : undefined,
    run: values => { setSeats(values.seats ?? ''); setSeatError(false) },
  })
  for (const action of actions) {
    const upgrade = action.id === 'upgrade'
    const button = { id: 'plan-' + action.id, label: action.label, primary: upgrade, disabled: !action.enabled || pending }
    if (fixedSeats && upgrade) items.push({ ...button, kind: 'submit', form: 'upgrade',
      run: values => void run(action, values.seats ?? '').catch(() => undefined) })
    else items.push({ ...button, kind: 'button', danger: action.id === 'cancel',
      run: () => void run(action).catch(() => undefined) })
    if (!action.enabled && action.disabled_reason) items.push({ id: action.id + '-reason', kind: 'notice',
      label: action.disabled_reason })
  }
  if (error) items.push({ id: 'plan-error', kind: 'notice', tone: 'danger', label: error })
  if (plan.preview) return <Cancellation plan={plan} frame={{ ...frame, items }} />
  return <Addons frame={{ ...frame, items }} data={data} />
}

function Cancellation({ frame, plan }: { frame: AccountFrame; plan: Plan }) {
  const { i18n } = useTranslation()
  const { t, preview, confirmation, close, confirm, confirmAction, confirmationPending: busy } = plan
  const initial = preview?.confirm_action.default_selection ?? null
  const [selection, select] = useState<BillingCancellationSelection | null>(initial)
  if (!preview) return null
  const title = confirmation?.title ?? preview.title
  const items: AdminItem[] = [{ id: 'message', kind: 'notice', label: confirmation?.message ?? preview.message,
    tone: confirmation ? 'success' : 'warning' }]
  if (confirmation) {
    confirmation.cancelled_services.forEach((service, index) => items.push({ id: 'ended-' + index, kind: 'row',
      label: service.display_name, detail: service.effective_at
        ? t('cancellation.effective', { date: new Date(service.effective_at).toLocaleDateString(i18n.language) }) : undefined }))
  } else {
    if (preview.choices.length) items.push({ id: 'choose', kind: 'row', label: t('cancellation.chooseWhatToCancel') })
    preview.choices.forEach((choice, index) => items.push({ id: 'option-' + index, kind: 'row',
      label: choice.label, detail: choice.description, meta: selection === choice.id ? '✓' : undefined,
      run: busy ? undefined : () => select(choice.id) }))
    if (preview.direct_services.length) items.push({ id: 'direct', kind: 'row', label: t('cancellation.directSubscriptions') })
    preview.direct_services.forEach((service, index) => items.push({ id: 'direct-' + index, kind: 'row',
      label: service.display_name, detail: t('cancellation.directUsers', { count: service.direct_user_count }) }))
  }
  const indirect = (confirmation ?? preview).indirect_services
  if (indirect.length) items.push({ id: 'indirect', kind: 'row', label: t('cancellation.indirectServices') })
  indirect.forEach((service, index) => items.push({ id: 'indirect-' + index, kind: 'row',
    label: service.display_name, detail: service.impact }))
  const error = billingActionErrorMessage(confirmAction.error)
  if (error) items.push({ id: 'failed', kind: 'notice', tone: 'danger', label: error })
  items.push({ id: 'close', kind: 'button', disabled: busy, run: close,
    label: t(confirmation ? 'cancellation.close' : 'cancellation.keepSubscription') })
  if (!confirmation) items.push({ id: 'confirm', kind: 'button', danger: true,
    disabled: busy || preview.confirm_action.selection_required && !selection,
    label: busy ? t('cancellation.confirming') : preview.confirm_action.label,
    run: () => void confirm(selection).catch(() => undefined) })
  return <AdminContent {...frame} sheet={{ title, items, close }} />
}

function Addons({ frame, data: overview }: Props) {
  const { i18n } = useTranslation()
  const { state } = useAdminList()
  const { t, capability, addons, cancellationConfirm, preview, confirmation, data, targetTeam, sells, offers,
    actionPending, actionError, run, close, confirm } = useRecurringAddons(overview.financial_scope)
  const items = [...frame.items]
  const pending = state(capability, t('addons.capabilityUnavailable'), 'grant-')
    ?? state(addons, t('addons.unavailable'), 'addon-')
  if (pending) return <AdminContent {...frame} items={[...items, ...pending]} />
  if (data && offers.length) items.push({ id: 'addons', kind: 'row',
    label: targetTeam ? t('addons.forTeam', { name: targetTeam.label }) : t('addons.title'), detail: data.description })
  offers.forEach((offer, index) => {
    items.push({ id: 'addon-' + index, kind: 'row', label: offer.name, meta: offer.monthly_price.display,
      detail: [offer.description, offer.entitlement.display_status, offer.entitlement.description, ...offer.benefits]
        .filter(Boolean).join('\n') })
    if (data?.viewer.role !== 'billing_manager') return
    for (const action of offer.actions) {
      if (!sells && action.id !== 'cancel') continue
      if (action.id === 'subscribe' && offer.subscription && !action.enabled) continue
      const id = 'addon-' + index + '-' + action.id
      items.push({ id, kind: 'button', label: action.label, disabled: !action.enabled || actionPending,
        primary: action.id === 'subscribe', danger: action.id === 'cancel', run: () => run(offer, action) })
      if (!action.enabled && action.disabled_reason) items.push({ id: id + '-reason', kind: 'notice',
        label: action.disabled_reason })
    }
  })
  const error = billingActionErrorMessage(actionError)
  if (error && !preview) items.push({ id: 'addon-error', kind: 'notice', tone: 'danger', label: error })
  let sheet: AdminSheet | undefined
  if (preview) {
    const busy = cancellationConfirm.isPending
    const { subscription } = preview
    const actions: AdminItem[] = [{ id: 'description', kind: 'notice',
      label: confirmation?.description ?? preview.description, tone: confirmation ? 'success' : 'warning' }]
    if (!confirmation) actions.push({ id: 'offer', kind: 'row', label: t('addons.offer'), detail: subscription.offer_name },
      { id: 'status', kind: 'row', label: t('addons.status'), detail: subscription.display_status },
      { id: 'ends', kind: 'row', label: t('addons.ends'), detail: subscription.cancellation_effective_at
        ? new Date(subscription.cancellation_effective_at).toLocaleString(i18n.language) : t('addons.periodBoundary') })
    if (error) actions.push({ id: 'failed', kind: 'notice', tone: 'danger', label: error })
    actions.push({ id: 'close', kind: 'button', label: t(confirmation ? 'addons.close' : 'addons.keep'),
      disabled: busy, run: close })
    if (!confirmation) actions.push({ id: 'confirm', kind: 'button', danger: true, disabled: busy,
      label: t(busy ? 'addons.confirming' : 'addons.confirmCancellation'), run: confirm })
    sheet = { title: confirmation?.title ?? preview.title, close, items: actions }
  }
  return <AdminContent {...frame} items={items} sheet={sheet} />
}
