import { useBillingInvoices } from '../../../facades/billing/useBillingInvoices'
import { formatCreditCount } from '../../../facades/billing/credit-display'
import { AdminContent, useAdminList } from './AdminContent'
import type { AdminItem, AdminPublisher } from '../../../lib/native-admin-presentation'

type Invoices = ReturnType<typeof useBillingInvoices>

export default function BillingInvoices({ publish }: AdminPublisher) {
  const data = useBillingInvoices()
  const { t, selectedId, setSelectedId, capability, canRead, list, detail, introduced, statedMode,
    historyPending } = data
  const { state } = useAdminList()
  const items: AdminItem[] = []
  if (statedMode) items.push({ id: 'mode', kind: 'notice', label: t(`overview.${statedMode}`) })
  if (introduced) items.push({ id: 'intro', kind: 'row', label: t('invoices.intro') })
  const loading = state(capability, t('invoices.unavailable'))
  if (loading) items.push(...loading)
  else if (!canRead) items.push({ id: 'denied', kind: 'empty', label: t('invoices.managerOnly') })
  else {
    items.push(...monthControls(data))
    if (selectedId) items.push({ id: 'back', kind: 'button', label: t('invoices.all'), run: () => setSelectedId(null) })
    const pending = state(selectedId ? detail : list, t('invoices.unavailable'))
    if (historyPending) items.push(
      { id: 'history', kind: 'notice', label: t('invoices.pendingReconciliation') },
      { id: 'refresh', kind: 'button', label: t('invoices.refreshHistory'), run: () => void list.refetch() },
    )
    else if (pending) items.push(...pending)
    else if (selectedId) items.push(...invoiceDetails(data))
    else items.push(...invoiceList(data))
  }
  return <AdminContent title={t('invoices.title')} items={items} publish={publish} />
}

function monthControls({ month, setMonth, t, i18n }: Invoices): AdminItem[] {
  const year = Number(month.slice(0, 4))
  const formatter = new Intl.DateTimeFormat(i18n.resolvedLanguage ?? i18n.language, { month: 'long', timeZone: 'UTC' })
  return [
    { id: 'year', kind: 'chips', label: t('invoices.month'), selected: String(year),
      choices: [year - 1, year, year + 1].filter(y => y > 0 && y <= 9999).map(y => ({
        id: String(y), label: String(y), run: () => setMonth(String(y).padStart(4, '0') + month.slice(4)),
      })) },
    { id: 'month', kind: 'select', label: t('invoices.month'), selected: month,
      choices: Array.from({ length: 12 }, (_, index) => {
        const id = month.slice(0, 5) + String(index + 1).padStart(2, '0')
        return { id, label: formatter.format(new Date(id + '-01T00:00:00Z')), run: () => setMonth(id) }
      }) },
  ]
}

function invoiceList({ t, list, invoices, setSelectedId, setCursor }: Invoices): AdminItem[] {
  const items: AdminItem[] = []
  if (!invoices.length && !list.data?.invoices.length) items.push({
    kind: 'empty', id: 'empty', label: t('invoices.empty'),
  })
  for (const item of invoices) {
    const credit = item.totals.customer_credit_due
    const total = item.kind === 'credit_note' ? credit && t('invoices.creditDue', { amount: credit.display })
      : t('invoices.paidThisMonth', { amount: item.payments_in_charge_month.display })
    items.push({ kind: 'row', id: item.invoice_id,
      label: t(`invoices.kind.${item.kind}`) + ' · ' + (item.number ?? t('invoices.pendingDocument')),
      detail: [item.charged_at.slice(0, 10), t(`invoices.status.${item.status}`), total].filter(Boolean).join(' · '),
      run: () => setSelectedId(item.invoice_id) })
  }
  if (list.data?.next_cursor) items.push({ id: 'older', kind: 'button', label: t('invoices.loadOlder'),
    disabled: list.isFetching, run: () => setCursor(list.data?.next_cursor ?? null) })
  return items
}

function invoiceDetails({ t, i18n, invoice, downloading, download, downloadError }: Invoices): AdminItem[] {
  if (!invoice) return []
  const credit = invoice.kind === 'credit_note'
  const total = invoice.totals
  const items: AdminItem[] = [{ kind: 'row', id: 'invoice',
    label: t(`invoices.kind.${invoice.kind}`) + ' · ' + (invoice.number ?? t('invoices.pendingDocument')),
    detail: t(`invoices.status.${invoice.status}`) + ' · ' + invoice.charged_at.slice(0, 10) }]
  const row = (id: string, label: string) => items.push({ id, label, kind: 'row' })
  if (credit) {
    row('amount', t('invoices.creditNoteAmount', { amount: total.gross_total.display }))
    if (total.customer_credit_due) row('due', t('invoices.creditDue', { amount: total.customer_credit_due.display }))
  } else {
    row('month-paid', t('invoices.paidThisMonth', { amount: invoice.payments_in_charge_month.display }))
    row('gross', t('invoices.gross', { amount: total.gross_total.display }))
  }
  row('tax', t('invoices.tax', { amount: total.tax?.display ?? t('invoices.unconfirmed') }))
  if (!credit) {
    row('paid', t('invoices.totalPaid', { amount: total.total_paid.display }))
    if (BigInt(total.refunded_amount.amount_minor) > 0n) row('refunded', t('invoices.refunded', { amount: total.refunded_amount.display }))
    row('outstanding', t('invoices.outstanding', { amount: total.outstanding.display }))
  }
  row('charges', t('invoices.charges'))
  for (const charge of invoice.charges) items.push({
    id: 'charge-' + charge.line_id, kind: 'row', label: charge.label + ' · ' + charge.amount.display,
    detail: charge.credits_purchased === null ? undefined : t('invoices.creditsPurchased', {
      amount: formatCreditCount(charge.credits_purchased, i18n.resolvedLanguage ?? i18n.language),
    }),
  })
  if (invoice.document && invoice.document_available) items.push({
    id: 'download', kind: 'button', disabled: downloading, run: () => void download(invoice),
    label: downloading ? t('cycles.downloading') : t(credit ? 'invoices.downloadCreditNote' : 'invoices.download'),
  })
  else row('unavailable', t('invoices.pendingDocument'))
  if (downloadError) items.push({ id: 'download-error', kind: 'notice', tone: 'danger', label: t('cycles.downloadError') })
  return items
}
