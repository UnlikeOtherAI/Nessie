import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { BillingOrganisationFundingV1, BillingOrganisationOverviewV1 } from '@unlikeotherai/billing-statement-protocol'
import { useAutoTopUp } from '../../../components/features/billing/UoaBillingAutoTopUpDialog'
import { useBuyCredits } from '../../../components/features/billing/UoaBillingBuyCreditsDialog'
import { billingActionErrorMessage } from '../../../facades/billing/action-errors'
import { reloadOptionSentence } from '../../../facades/billing/credit-offers'
import { isAppStoreApp } from '../../../lib/app-store-app'
import type { AdminItem } from '../../../lib/native-admin-presentation'
import { openExternalUrl } from '../../../lib/open-external-url'
import type { AccountFrame } from './AccountSection'
import { AdminContent } from './AdminContent'
import { BillingPlan } from './BillingPlan'

type Panel = { frame: AccountFrame; credits: BillingOrganisationFundingV1; onClose: () => void }

export function BillingFunding({ frame, data }: { frame: AccountFrame; data: BillingOrganisationOverviewV1 }) {
  const { t } = useTranslation('billing')
  const [editing, show] = useState<'automatic' | 'buy'>()
  const { funding } = data.sections
  const items = [...frame.items]
  if (funding.state === 'confirmed') {
    const { automatic_top_up: automatic, capabilities, funding_policy: policy } = funding.data
    if (isAppStoreApp()) items.push({ id: 'support', kind: 'button', label: t('recovery.contactSupport'),
      run: () => void openExternalUrl('mailto:support@nessie.works') })
    else {
      items.push({ id: 'buy', kind: 'button', primary: true, label: t('credits.buyCredits'),
        disabled: !capabilities.can_top_up, run: () => show('buy') },
      { id: 'automatic', kind: 'row', label: t('credits.autoTopUp'), detail: automatic.description,
        meta: automatic.display_status, run: capabilities.can_manage_automatic_top_up ? () => show('automatic') : undefined })
      if (!capabilities.can_top_up) items.push({ id: 'policy', kind: 'notice', label: policy.description })
      const props = { frame: { ...frame, items }, credits: funding.data, onClose: () => show(undefined) }
      if (editing === 'buy' && capabilities.can_top_up) return <Buy {...props} />
      if (editing === 'automatic' && capabilities.can_manage_automatic_top_up) return <Automatic {...props} />
    }
  }
  return <BillingPlan frame={{ ...frame, items }} data={data} />
}

function Buy({ frame, credits: current, onClose }: Panel) {
  const { t: common } = useTranslation('common')
  const { credits, t, topUp, stale, setSelectedId, selected, rate, choices, buy } =
    useBuyCredits({ credits: current, onClose })
  const busy = topUp.isPending
  const close = () => { if (!busy) onClose() }
  const items: AdminItem[] = [{ id: 'description', kind: 'notice', label: credits.funding_policy.description }]
  choices.forEach((offer, index) => items.push({ id: 'offer-' + index, kind: 'row', label: offer.label,
    meta: selected?.id === offer.value ? '✓' : undefined, detail: offer.description,
    run: offer.disabled || busy || stale ? undefined : () => setSelectedId(offer.value) }))
  if (rate) items.push({ id: 'rate', kind: 'notice', label: rate })
  if (selected && !selected.action.enabled && selected.action.disabled_reason) items.push({ id: 'unavailable',
    kind: 'notice', label: t('buy.unavailableReason', { reason: selected.action.disabled_reason }) })
  if (topUp.isError) items.push({ id: 'failed', kind: 'notice', tone: 'danger',
    label: billingActionErrorMessage(topUp.error) ?? t('statement.actionError') })
  items.push({ id: 'checkout', kind: 'button', primary: true,
    label: busy ? t('buy.redirecting') : selected?.action.label ?? t('buy.noAvailableOffers'),
    disabled: !selected?.action.enabled || busy || stale, run: buy },
  { id: 'close', kind: 'button', disabled: busy, label: stale ? t('credits.reviewUpdatedOptions') : common('cancel'), run: close })
  return <AdminContent {...frame} sheet={{ title: credits.funding_policy.title, close, items }} />
}

function Automatic({ frame, credits, onClose }: Panel) {
  const { t: common } = useTranslation('common')
  const { t, i18n, automatic, disable, recover, on, setSelectedId, selected, action, error, stale,
    pending, blocked, apply } = useAutoTopUp({ credits, onClose })
  const close = () => { if (!pending) onClose() }
  const items: AdminItem[] = [{ id: 'description', kind: 'notice', label: automatic.description }]
  if (on) items.push({ id: 'charged', kind: 'notice',
    label: t('autoTopUp.chargedThisMonth', { amount: automatic.charged_this_month.display }) })
  automatic.options.forEach((option, index) => items.push({ id: 'option-' + index, kind: 'row',
    label: reloadOptionSentence(option, (key, values) => t(key, values), i18n.resolvedLanguage),
    meta: option === selected ? '✓' : undefined,
    run: blocked ? undefined : () => setSelectedId(option.setup_action.request.body.option_id) }))
  if (action) {
    if (!action.enabled && action.disabled_reason) items.push({ id: 'reason', kind: 'notice', label: action.disabled_reason })
    items.push({ id: 'apply', kind: 'button', primary: true, label: action.label, disabled: !action.enabled || blocked, run: apply })
  }
  const recovery = automatic.recover_action
  if (recovery?.enabled) items.push({ id: 'recover', kind: 'button', label: recovery.label, disabled: blocked,
    run: () => recover.mutate({ billing_context: recovery.request.body.billing_context }, { onSuccess: onClose }) })
  const stop = automatic.disable_action
  if (stop?.enabled) items.push({ id: 'stop', kind: 'button', label: stop.label, disabled: blocked,
    run: () => disable.mutate({ billing_context: stop.request.body.billing_context }, { onSuccess: onClose }) })
  if (error) items.push({ id: 'failed', kind: 'notice', tone: 'danger',
    label: billingActionErrorMessage(error) ?? t('statement.actionError') })
  items.push({ id: 'close', kind: 'button', disabled: pending, run: close,
    label: stale ? t('credits.reviewUpdatedOptions') : common('cancel') })
  return <AdminContent {...frame} sheet={{ title: t('autoTopUp.title'), close, items }} />
}
