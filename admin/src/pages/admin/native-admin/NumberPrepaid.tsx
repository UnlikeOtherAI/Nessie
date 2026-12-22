import { useTranslation } from 'react-i18next'
import { useLocation } from 'react-router-dom'
import { billingActionErrorMessage } from '../../../facades/billing/action-errors'
import { useUoaBillingCapability } from '../../../facades/billing/hooks'
import { isSmsCreditRefusal } from '../../../facades/sms/errors'
import { isAppStoreApp } from '../../../lib/app-store-app'
import type { AdminPublisher, AdminScreen } from '../../../lib/native-admin-presentation'
import { openExternalUrl } from '../../../lib/open-external-url'
import { rememberBillingReturn } from '../../../navigation/billing-return'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { usePrepaidForm } from '../../../components/features/sms/usePrepaidForm'
import { AdminContent, useAdminList } from './AdminContent'
import type { NumberPage } from './NumberRouting'

export function NumberPrepaid({ number, ...screen }: NumberPage) {
  const { t, commonT, status, action, check, busy, credits, setCredits, attempted, saved, setSaved,
    valid, reserve, generation } = usePrepaidForm(number)
  const { state } = useAdminList()
  const items = [...screen.items]
  items.push({ id: 'prepaid', kind: 'row', label: t('prepaid.title'),
    detail: t('prepaid.explanation', { team: number.teamName }) })
  const pending = state(status, t('loadFailed'), 'prepaid-')
  if (pending) items.push(...pending)
  else if (status.data) {
    const { incoming, incomingRecovery, reservedCredits, outgoing } = status.data
    items.push({ id: 'incoming', kind: 'row', label: t(`prepaid.incoming.${incoming}`),
      detail: [incomingRecovery && incomingRecovery !== 'clear' && t(`prepaid.recovery.${incomingRecovery}`),
        reservedCredits != null && t('prepaid.reserved', { credits: reservedCredits }),
        number.agentId && t(outgoing === 'active' ? 'prepaid.agentActive' : 'prepaid.agentUnavailable')]
        .filter(Boolean).join('\n') },
    { id: 'reconcile', kind: 'button', label: t('checkStatus'), disabled: status.isFetching || busy,
      run: () => check.mutate({ path: 'teams/' + number.teamId + '/numbers/' + number.id + '/prepaid/reconcile' }) })
    const error = billingActionErrorMessage(check.error)
    if (error) items.push({ id: 'reconcile-error', kind: 'notice', tone: 'danger', label: error })
    if (incoming !== 'retired') {
      const id = 'credits-' + generation
      items.push({ id, kind: 'field', form: 'prepaid', label: t('prepaid.additionalCredits'), detail: t('prepaid.reserveHelp'),
        required: true, disabled: busy, value: credits, limit: 80,
        error: attempted && !valid ? credits.trim() ? t('prepaid.amountGreaterThanZero') : commonT('required') : undefined,
        run: values => { setCredits(values[id] ?? ''); setSaved(false) } })
      if (saved) items.push({ id: 'reserved', kind: 'notice', tone: 'success', label: t('prepaid.saved') })
      const failed = billingActionErrorMessage(action.error)
      const refused = isSmsCreditRefusal(action.error)
      if (refused || failed) items.push({ id: 'reserve-error', kind: 'notice', tone: 'warning',
        label: refused ? t('prepaid.insufficient') : failed! })
      items.push({ id: 'reserve', kind: 'submit', form: 'prepaid', primary: true, label: t('prepaid.reserve'),
        disabled: busy, run: values => reserve(values[id] ?? '') })
      if (refused) return <CreditRecovery {...screen} items={items} />
    }
  }
  return <AdminContent {...screen} items={items} />
}

function CreditRecovery(screen: AdminScreen & AdminPublisher) {
  const { t: billing } = useTranslation('billing')
  const capability = useUoaBillingCapability({ pollForAttention: true })
  const location = useLocation()
  const navigate = useOpenRoute()
  const items = [...screen.items]
  if (capability.isError) {
    items.push({ id: 'billing-error', kind: 'notice', label: billing('recovery.unavailable') },
      { id: 'billing-retry', kind: 'button', label: billing('recovery.retry'), disabled: capability.isFetching,
        run: () => { void capability.refetch() } })
  } else if (capability.data?.canManageBilling === true) {
    items.push(isAppStoreApp() ? { id: 'support', kind: 'button', label: billing('recovery.contactSupport'),
      run: () => void openExternalUrl('mailto:support@nessie.works') }
      : { id: 'billing', kind: 'button', label: billing('recovery.manage'),
        run: () => { rememberBillingReturn(location.pathname); void navigate('/admin/billing') } })
  } else if (capability.data) items.push({ id: 'member', kind: 'notice', label: billing('recovery.member') })
  return <AdminContent {...screen} items={items} />
}
