import { cycleStateLabels, useBillingCycles } from '../../../facades/billing/useBillingCycles'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { AdminContent, useAdminList } from './AdminContent'
import type { AdminItem, AdminPublisher } from '../../../lib/native-admin-presentation'

type Cycles = ReturnType<typeof useBillingCycles>

export default function BillingCycles({ publish }: AdminPublisher) {
  const data = useBillingCycles()
  const { t, selectedId, setSelectedId, setCursor, capability, canRead, list, detail, billingMode, introduced,
    statedMode, olderCycles } = data
  const open = useOpenRoute()
  const { state } = useAdminList()
  const items: AdminItem[] = []
  if (statedMode) items.push({ id: 'mode', kind: 'notice', label: t(`overview.${statedMode}`) })
  if (introduced) items.push({ id: 'intro', kind: 'row', label: t('cycles.intro') })
  const loading = state(capability, t('cycles.unavailable'))
  if (loading) items.push(...loading)
  else if (!canRead) items.push({ id: 'denied', kind: 'empty', label: t('cycles.managerOnly') })
  else {
    const mode = billingMode ? '?billing_mode=' + billingMode : ''
    items.push({ id: 'invoices', kind: 'row', label: t('invoices.view'), run: () => void open('/admin/billing/invoices' + mode) })
    if (selectedId) items.push({ id: 'back', kind: 'button', label: t('cycles.allCycles'), run: () => setSelectedId(null) })
    const pending = state(selectedId ? detail : list, t('cycles.unavailable'))
    if (pending) items.push(...pending)
    else if (selectedId) items.push(...cycleDetails(data))
    else {
      if (!olderCycles.length && !list.data?.cycles.length) items.push({
        kind: 'empty', id: 'empty', label: t('cycles.empty'),
      })
      for (const item of olderCycles) {
        const amounts = item.state === 'voided' ? [] : item.totals.map(total => total.total_due.display)
        items.push({ kind: 'row', id: item.cycle_id,
          label: item.period.month + ' · ' + t(`cycles.${item.scope.cycle_scope}`),
          detail: [t(`cycles.${cycleStateLabels[item.state]}`), ...amounts].join(' · '),
          run: () => setSelectedId(item.cycle_id) })
      }
      if (list.data?.next_cursor) items.push({ kind: 'button', id: 'older', label: t('cycles.loadOlder'),
        disabled: list.isFetching, run: () => setCursor(list.data?.next_cursor ?? null) })
    }
  }
  return <AdminContent title={t('cycles.title')} publish={publish} items={items} />
}

function cycleDetails({ cycle, t, utcDate, credits, pendingDocument, download, downloadError }: Cycles): AdminItem[] {
  if (!cycle) return []
  const voided = cycle.state === 'voided'
  const items: AdminItem[] = []
  const row = (id: string, label: string, detail?: string) => items.push({ kind: 'row', id, label, detail })
  const consumed = (value: string | null) => t(voided ? 'cycles.historicalCredits' : 'cycles.credits',
    { amount: credits(value) })
  row('period', cycle.period.month + ' · ' + t(`cycles.${cycleStateLabels[cycle.state]}`),
    t(`cycles.${cycle.scope.cycle_scope}`) + ' · ' + utcDate(cycle.period.starts_at) + ' — ' + utcDate(cycle.period.ends_at) + ' UTC')
  if (voided) items.push({ kind: 'notice', id: 'void', label: t('cycles.voidedNoDue') })
  for (const total of cycle.totals) {
    if (!voided) row('total-' + total.currency, t('cycles.totals', {
      subscription: total.subscription.display, usage: total.usage_charge.display,
      credits: total.credits_applied.display,
      due: total.total_due.display, paid: total.total_paid.display, outstanding: total.outstanding.display,
    }))
    if (total.customer_credit_due) row('due-' + total.currency,
      t('cycles.customerCreditDue', { amount: total.customer_credit_due.display }))
  }
  if (cycle.subscription_lines.length) row('subscription', t(voided ? 'cycles.historicalSubscription' : 'cycles.subscription'))
  for (const line of cycle.subscription_lines) {
    const terms = line.charge_basis === 'per_seat'
      ? t('cycles.seatTerms', { price: line.unit_price.display, quantity: line.quantity,
        policy: t(line.seat_policy === 'fixed' ? 'cycles.fixedSeats' : 'cycles.automaticSeats'),
        timing: t(line.seat_timing === 'prorated' ? 'cycles.prorated' : 'cycles.fullMonth') })
      : t('cycles.flatTerms', { price: line.unit_price.display })
    const intervals = line.intervals.map(interval => t('cycles.interval', {
      quantity: interval.quantity, start: utcDate(interval.starts_at), end: utcDate(interval.ends_at),
    }) + ' UTC')
    row('sub-' + line.id, line.label + ' · ' + line.customer_charge.display, [terms, ...intervals].join('\n'))
  }
  if (cycle.usage_lines.length) row('usage', t(voided ? 'cycles.historicalUsageCharges' : 'cycles.usageCharges'))
  for (const line of cycle.usage_lines) {
    row('usage-' + line.id, line.label + ' · ' + (line.customer_charge?.display ?? t('cycles.chargeUnconfirmed')),
      consumed(line.credits_consumed))
  }
  const { opening_balance: opening, closing_balance: closing } = cycle.credits
  row('credits', consumed(cycle.credits.consumed), [
    opening !== null && t('cycles.openingBalance', { amount: credits(opening) }),
    closing !== null && t('cycles.closingBalance', { amount: credits(closing) }),
  ].filter(Boolean).join('\n') || undefined)
  if (cycle.documents.length || !voided) {
    row('documents', t('cycles.documents'), cycle.documents.length ? undefined : t('cycles.noDocuments'))
    for (const doc of cycle.documents) {
      const label = [t(`cycles.${doc.kind}`), doc.number].filter(Boolean).join(' · ')
      const ready = doc.state === 'available' && doc.download_action
      row('doc-' + doc.document_id, label, ready ? undefined : t('cycles.pending'))
      if (ready) items.push({ kind: 'button', id: 'download-' + doc.document_id, disabled: pendingDocument !== null,
        label: pendingDocument === doc.document_id ? t('cycles.downloading') : t('cycles.download', { format: doc.format.toUpperCase() }),
        run: () => void download(doc) })
    }
    if (downloadError) items.push({ kind: 'notice', id: 'failed', tone: 'danger', label: t('cycles.downloadError') })
  }
  if (cycle.adjustments.length) row('adjustments', t('cycles.adjustments'),
    cycle.adjustments.map(adjustment => adjustment.customer_amount.display).join(' · '))
  return items
}
