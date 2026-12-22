import { useTranslation } from 'react-i18next'
import type { BillingOrganisationSectionV1 } from '@unlikeotherai/billing-statement-protocol'
import { billingActionErrorMessage } from '../../../facades/billing/action-errors'
import { useUoaBillingFundingRequest } from '../../../facades/billing/hooks'
import { useUoaOrganisationBilling } from '../../../facades/billing/organisation'
import { useUoaTeamUsage } from '../../../facades/billing/team-usage'
import { isAppStoreApp } from '../../../lib/app-store-app'
import type { AdminItem, AdminPublisher } from '../../../lib/native-admin-presentation'
import { clearBillingReturn } from '../../../navigation/billing-return'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { useBillingPage } from '../../TokenUsagePage'
import { AdminContent, useAdminList } from './AdminContent'
import type { AccountFrame } from './AccountSection'
import { BillingFunding } from './BillingFunding'
import { useRegionItems } from './BillingRegion'

type Model = ReturnType<typeof useBillingPage>

export default function Billing({ publish }: AdminPublisher) {
  const model = useBillingPage()
  const { t, me, billingCapability, canReadTeam, canManage } = model
  const { state } = useAdminList()
  const title = t(canReadTeam ? 'teamUsage.title' : 'page.creditsAndBillingTitle')
  const pending = state(billingCapability, t('recovery.unavailable'))
  if (!me || pending) return <AdminContent title={title} publish={publish}
    items={pending ?? [{ id: 'sign-in', kind: 'empty', label: t('signInRequired') }]} />
  const scope = billingCapability.data?.scope
  const key = JSON.stringify([scope?.userId, scope?.organisationId, scope?.teamId, scope?.tokenVersion])
  const frame = { title, publish, items: [] }
  if (canManage) return <Manager key={key} frame={frame} model={model} />
  if (canReadTeam) return <TeamUsage key={key} {...frame} />
  return <RequestFunding key={key} {...frame} />
}

function RequestFunding(frame: AccountFrame) {
  const { t } = useTranslation('billing')
  const funding = useUoaBillingFundingRequest()
  const items: AdminItem[] = [{ id: 'restricted', kind: 'notice', label: t('overview.managerOnly') }]
  if (funding.data?.delivered) items.push({ id: 'sent', kind: 'notice', tone: 'success',
    label: t('credits.fundingRequestDelivered') })
  else {
    items.push({ id: 'ask', kind: 'button', primary: true, disabled: funding.isPending, run: () => funding.mutate(),
      label: t(funding.isPending ? 'credits.fundingRequestSending' : 'credits.askForCredits') })
    if (funding.data) items.push({ id: 'not-sent', kind: 'notice', label: t('credits.fundingRequestNotDelivered') })
    if (funding.isError) items.push({ id: 'failed', kind: 'notice', tone: 'danger',
      label: billingActionErrorMessage(funding.error) ?? t('credits.fundingRequestFailed') })
  }
  return <AdminContent {...frame} items={items} />
}

function useRead(overview: { isFetching: boolean; refetch: () => unknown }) {
  const { t, i18n } = useTranslation('billing')
  const time = (value: string) => new Intl.DateTimeFormat(i18n.resolvedLanguage ?? i18n.language,
    { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value))
  const items: AdminItem[] = []
  function section<T>(id: string, title: string, source: BillingOrganisationSectionV1<T>, show: (value: T) => void) {
    if (source.state === 'confirmed') return show(source.data)
    const unavailable = source.state === 'unavailable'
    items.push({ id, kind: 'notice', label: title + '\n' + source.message, tone: unavailable ? 'danger' : 'warning' })
    if (unavailable) items.push({ id: id + '-retry', kind: 'button', label: t('cycles.retry'), disabled: overview.isFetching,
      run: () => void overview.refetch() })
  }
  const asOf = (value: string) => t('overview.asOf', { time: time(value) })
  return { t, section, time, asOf, items }
}

function TeamUsage(frame: AccountFrame) {
  const query = useUoaTeamUsage()
  const { t, items, section, asOf, time } = useRead(query)
  const { state } = useAdminList()
  const pending = state(query, t('teamUsage.unavailable'))
  const data = query.data
  if (!data || pending) return <AdminContent {...frame} items={pending ?? []} />
  const { activity, recorded_credit_usage: usage, retained_credits: history } = data.sections
  items.push({ id: 'team', kind: 'row', label: data.team.name + ' · ' + data.period.month, detail: data.description })
  section('activity', t('teamUsage.activity'), activity, value => {
    items.push({ id: 'calls', kind: 'row', label: value.recorded_calls.label, detail: value.recorded_calls.display,
      meta: [activity.message, asOf(value.as_of)].join(' · ') })
  })
  section('recorded', t('teamUsage.recorded'), usage, value => {
    items.push({ id: 'recorded', kind: 'row', label: t('teamUsage.recorded'), detail: usage.message, meta: asOf(value.as_of) })
    if (!value.sources.length) items.push({ id: 'no-usage', kind: 'empty', label: t('teamUsage.empty') })
    value.sources.forEach((source, index) => items.push({ id: 'usage-' + index, kind: 'row', label: source.label,
      detail: source.recorded_usage.display, meta: source.waived_usage.credits === '0' ? undefined
        : t('teamUsage.waived') + ' · ' + source.waived_usage.display }))
  })
  section('retained', t('teamUsage.retained'), history, value => {
    items.push({ id: 'retained', kind: 'row', label: t('teamUsage.retained'), detail: history.message })
    if (!value.records.length) items.push({ id: 'no-records', kind: 'empty', label: t('teamUsage.empty') })
    value.records.forEach((record, index) => items.push({ id: 'record-' + index, kind: 'row', label: record.label,
      detail: record.recorded_balance.display, meta: time(record.recorded_at) }))
  })
  return <AdminContent {...frame} items={items} />
}

function useCheckout(model: Model) {
  const { t, regionView, regionFirst, paymentRefresh: refresh, purchaseStatus, showReturn,
    returnTone, returnPath, continuePaymentError } = model
  const navigate = useOpenRoute()
  const region = useRegionItems()
  const items: AdminItem[] = []
  if (showReturn) {
    const failed = refresh.status === 'failed'
    const partial = refresh.status === 'purchaseProjectionRefreshFailed'
    const status = purchaseStatus?.message ?? t(failed ? 'checkout.refreshFailed'
      : refresh.status === 'refreshed' ? 'checkout.refreshed' : 'checkout.refreshing')
    const extra = purchaseStatus && (failed || partial) && t(partial ? 'checkout.detailsRefreshFailed' : 'checkout.refreshFailed')
    items.push({ id: 'checkout', kind: 'notice', tone: returnTone === 'info' ? undefined : returnTone,
      label: [purchaseStatus?.title ?? t('checkout.title'), status, extra].filter(Boolean).join('\n') })
    if (refresh.canContinuePayment && !isAppStoreApp()) items.push({ id: 'resume', kind: 'button', primary: true,
      label: t('checkout.continuePayment'), disabled: refresh.continuePaymentPending, run: () => void refresh.continuePayment() })
    items.push({ id: 'refresh', kind: 'button', label: t('checkout.refresh'),
      disabled: refresh.status === 'refreshing', run: refresh.refresh })
    if (continuePaymentError) items.push({ id: 'continue-error', kind: 'notice', tone: 'danger', label: continuePaymentError })
  }
  if (returnPath) items.push({ id: 'back', kind: 'row', label: t('recovery.back'),
    run: () => { clearBillingReturn(); void navigate(returnPath) } })
  if (regionView?.region) items.push({ id: 'region', kind: 'row', label: t('region.title'),
    detail: t('region.names.' + regionView.region) + ' · ' + regionView.currency })
  else {
    if (regionFirst) items.push({ id: 'unset', kind: 'notice', tone: 'warning',
      label: t('region.unsetTitle') + '\n' + t('region.unsetBody') })
    items.push(...region)
  }
  return items
}

function Manager({ frame, model }: { frame: AccountFrame; model: Model }) {
  const query = useUoaOrganisationBilling()
  const { items, section, t, asOf } = useRead(query)
  const { state } = useAdminList()
  const open = useOpenRoute()
  items.push(...useCheckout(model))
  const pending = state(query, t('overview.unavailable'))
  const data = query.data
  if (pending || !data) return <AdminContent {...frame} items={[...items, ...pending ?? []]} />
  const { accrued_bill: bill, credits, attention, funding, subscription, history } = data.sections
  const scope = data.financial_scope
  items.push({ id: 'mode', kind: 'row', label: t('overview.organisation'), detail: t('overview.' + scope.mode) })
  section('bill', t('overview.billToday'), bill, value => {
    const totals = value.totals.map(total => total.total_due.display)
    items.push({ id: 'bill', kind: 'row', label: t('overview.billToday'),
      detail: totals.join(' · ') || t('statement.totalUnavailable'), meta: asOf(value.as_of) + ' · ' + bill.message })
    value.lines.forEach((line, index) => items.push({ id: 'line-' + index, kind: 'row', label: line.label,
      detail: line.amount.display }))
  })
  section('credits', t('credits.balance'), credits, value => {
    items.push({ id: 'credits', kind: 'row', label: t('credits.balance'), detail: value.spendable_balance.display,
      meta: [asOf(value.as_of), credits.message, value.reserved_credits.credits !== '0'
        && t('overview.reserved', { amount: value.reserved_credits.display })].filter(Boolean).join(' · ') })
    if (value.billing_status.settlement_state !== 'current') items.push({ id: 'settlement', kind: 'notice',
      tone: 'warning', label: value.billing_status.message })
  })
  if (attention?.state === 'confirmed') attention.data.forEach((entry, index) => items.push({
    id: 'attention-' + index, kind: 'notice', tone: 'warning', label: t('credits.attention.' + entry.kind),
  }))
  section('funding', t('credits.buyCredits'), funding, () => {})
  section('plan', t('statement.yourPlan'), subscription, () => {})
  section('history', t('overview.history'), history, value => {
    const modes = new Set([scope.mode, ...(value.captured_sources ?? []).map(source => source.mode)])
    for (const mode of modes) {
      const meta = mode === scope.mode ? undefined : t('overview.' + mode)
      for (const kind of ['cycles', 'invoices']) items.push({ id: kind + '-' + mode, kind: 'row',
        label: t(kind + '.view'), meta, run: () => void open('/admin/billing/' + kind + '?billing_mode=' + mode) })
    }
  })
  const revision = JSON.stringify([scope.organisation_id, scope.epoch, scope.revision])
  return <BillingFunding key={revision} frame={{ ...frame, items }} data={data} />
}
