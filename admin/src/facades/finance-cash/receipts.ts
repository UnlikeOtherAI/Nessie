import { ApiClientError } from '@nessie/client-core'
import { FINANCE_CASH_RECEIPT_DETAIL_HEADER, FINANCE_CASH_RECEIPT_DETAIL_VERSION,
  FinanceCashDuplicateReceiptSchema, FinanceCashReceiptDetailSchema, FinanceCashReceiptMatchPageSchema,
  type FinanceCashReceiptMatchPage, type FinanceCashCommand, type FinanceCashReceiptDetail, type FinanceCashReceiptSnapshot } from '@nessie/schemas/finance-cash'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useFinancePageAdmission, useFinancePageRead } from '../finance-page-read'
import type { FinanceFact, FinanceFactGroup, FinanceTableModel } from '../../lib/interface/catalogue.generated'
import { formatNativeSummaryAmount } from '../finance-native-summary/presentation'
import { cashPagePath, type CashText } from './presentation'

export const cashReceiptPath = (id: string) => cashPagePath('receipts') + '/' + id
export const cashReceiptOriginalPath = (id: string) => '/api/v1/finance/cash/receipts/' + id + '/original'

export function useCashReceipt(id: string, page: number, enabled: boolean) {
  const api = useApiClient()
  const admission = useFinancePageAdmission()
  return useFinancePageRead(['cashReceipt', id, page], async () => {
    const result = await api.get('/api/v1/finance/cash/receipts/' + id + '?page=' + page, FinanceCashReceiptDetailSchema,
      { [FINANCE_CASH_RECEIPT_DETAIL_HEADER]: FINANCE_CASH_RECEIPT_DETAIL_VERSION })
    if (result.organizationId !== admission.organizationId || result.teamId !== admission.teamId
      || result.id !== id || result.historyPage !== page) throw new Error('Cash receipt scope mismatch')
    return result
  }, enabled)
}

export function useCashReceiptMatches(source: FinanceCashReceiptMatchPage['source'], id: string, page: number) {
  const api = useApiClient()
  const admission = useFinancePageAdmission()
  return useFinancePageRead(['cashReceiptMatches', source, id, page], async () => {
    const result = FinanceCashReceiptMatchPageSchema.parse(
      await api.get('/api/v1/finance/cash/receipt-matches/' + source + '/' + id + '?page=' + page),
    )
    if (result.organizationId !== admission.organizationId || result.teamId !== admission.teamId
      || result.source !== source || result.sourceId !== id || result.page !== page) throw new Error('Cash match scope mismatch')
    return result
  }, true)
}

export function cashReceiptMatchCommand(source: FinanceCashReceiptMatchPage['source'], sourceId: string,
  candidate: FinanceCashReceiptMatchPage['candidates'][number]): FinanceCashCommand {
  const fromReceipt = source === 'receipt'
  return { action: 'matchReceipt', receiptId: fromReceipt ? sourceId : candidate.id,
    entryId: fromReceipt ? candidate.id : sourceId, expectedRevision: candidate.receiptRevision }
}

export function cashReceiptCandidateLabel(candidate: FinanceCashReceiptMatchPage['candidates'][number],
  source: FinanceCashReceiptMatchPage['source'], locale: string) {
  const date = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone: 'UTC' })
    .format(new Date(candidate.date + 'T00:00:00Z'))
  return [candidate.title, source === 'receipt' ? candidate.account : null, date, candidate.supplier]
    .filter(Boolean).join(' · ')
}

export function cashReceiptMatchModel(
  result: FinanceCashReceiptMatchPage, locale: string, t: CashText,
): FinanceTableModel {
  const source = result.source
  return {
    title: t(source === 'receipt' ? 'cash.receiptMatch.findExpense' : 'cash.receiptMatch.findReceipt'),
    emptyLabel: t('cash.receiptMatch.empty'),
    columns: [{ id: 'candidate', label: t(source === 'receipt' ? 'cash.entry' : 'cash.receipt'), numeric: false }],
    rows: result.candidates.map(candidate => {
      const label = cashReceiptCandidateLabel(candidate, source, locale)
      return { id: candidate.id, cells: [label], openLabel: label }
    }),
  }
}

export function duplicateCashReceipt(
  error: unknown, scope: { organizationId?: string | null; teamId?: string | null },
) {
  if (!(error instanceof ApiClientError) || error.code !== 'FINANCE_CASH_DUPLICATE_RECEIPT') return
  const match = FinanceCashDuplicateReceiptSchema.safeParse(error.details)
  if (match.success && scope.organizationId === match.data.organizationId && scope.teamId === match.data.teamId)
    return match.data.receiptId
}

export const cashReceiptLinesAgree = (receipt: FinanceCashReceiptDetail) => !receipt.lines?.total
  || receipt.lines.total === receipt.money.amount

export function cashReceiptLineModel(
  receipt: FinanceCashReceiptDetail, locale: string, t: CashText,
): FinanceTableModel {
  return {
    title: t('cash.receiptLines.title'), emptyLabel: '',
    columns: [
      { id: 'description', label: t('cash.description'), numeric: false },
      { id: 'quantity', label: t('cash.receiptLines.quantity'), numeric: true },
      { id: 'unitPrice', label: t('cash.receiptLines.unitPriceLabel'), numeric: true },
      { id: 'tax', label: t('cash.receiptLines.taxTreatment'), numeric: false },
      { id: 'total', label: t('cash.amount'), numeric: true },
    ],
    rows: receipt.lines?.rows.map((line, index) => ({ id: String(index), cells: [
      line.description, formatNativeSummaryAmount(line.quantity, locale),
      [formatNativeSummaryAmount(line.unitPrice, locale),
        line.priceBasis === 'inclusive' ? t('cash.receiptLines.price.inclusive') : null].filter(Boolean).join(' · '),
      [t('cash.receiptLines.tax.' + line.treatment), line.rate ? line.rate + '%' : null,
        line.taxAmount ? formatNativeSummaryAmount(line.taxAmount, locale) + ' ' + receipt.money.currency : null]
        .filter(Boolean).join(' · '),
      formatNativeSummaryAmount(line.grossAmount, locale) + ' ' + receipt.money.currency,
    ] })) ?? [],
  }
}

export type ReceiptAction = 'editReceipt' | 'postReceipt' | 'voidReceipt'
export function cashReceiptActions(receipt: FinanceCashReceiptDetail): ReceiptAction[] {
  if (receipt.payableBill || receipt.status === 'voided') return []
  if (receipt.status === 'unposted') return [
    ...(receipt.post && cashReceiptLinesAgree(receipt) ? ['postReceipt' as const] : []),
    ...(receipt.write ? ['editReceipt' as const] : []),
    ...(receipt.void ? ['voidReceipt' as const] : []),
  ]
  return receipt.void && !receipt.movement?.existing && !receipt.movement?.matched ? ['voidReceipt'] : []
}

export function cashReceiptFacts(record: FinanceCashReceiptSnapshot, locale: string, t: CashText): FinanceFact[] {
  const dates = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone: 'UTC' })
  return [
    { label: t('cash.description'), value: record.label },
    { label: t('cash.date'), value: dates.format(new Date(record.date + 'T00:00:00Z')) },
    { label: t('cash.amount'), value: formatNativeSummaryAmount(record.money.amount, locale) + ' ' + record.money.currency },
    ...(record.merchant ? [{ label: t('cash.merchant'), value: record.merchant }] : []),
    ...(record.vatAmount ? [{ label: t('cash.vatAmount'),
      value: formatNativeSummaryAmount(record.vatAmount, locale) + ' ' + record.money.currency }] : []),
    ...(record.supplier ? [{ label: t('cash.supplier'), value: record.supplier }] : []),
    ...(record.receiptNumber ? [{ label: t('cash.receiptNumber'), value: record.receiptNumber }] : []),
  ]
}

export function cashReceiptHistory(receipt: FinanceCashReceiptDetail, locale: string, t: CashText,
  actorLabel: string, unknownActor: string): FinanceFactGroup[] {
  const time = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' })
  return receipt.history.map(event => ({
    id: String(event.revision),
    title: t('cash.receiptHistory.' + event.kind),
    facts: [
      { label: t('cash.receiptHistory.recordedAt'), value: time.format(new Date(event.recordedAt)) },
      ...(event.actorId === undefined ? [] : [{
        label: actorLabel, value: event.actorName ?? event.actorId ?? unknownActor,
      }]),
      ...(event.kind === 'matched' || event.kind === 'detached' ? [{ label: t('cash.entry'),
        value: [event.movement.title, event.movement.account, event.movement.date].join(' · ') }] : []),
      ...(event.kind === 'voided' || event.kind === 'detached' ? [{ label: t('cash.reason'), value: event.reason }] : []),
      ...(event.kind === 'lines' && event.previous.rows.length ? [{
        label: t('cash.receiptLines.title'),
        value: event.previous.rows.map(line => line.description + ' · ' + formatNativeSummaryAmount(line.grossAmount, locale)).join('\n'),
      }] : []),
      ...(event.kind === 'edited' ? cashReceiptFacts(event.previous, locale, t) : []),
      ...(event.kind === 'categorised' ? [{ label: t('cashLabels.category'),
        value: event.category?.name ?? t('cashLabels.uncategorized') }] : []),
      ...(event.kind === 'categorised' && event.suggested ? [{ label: t('cash.receiptCategory.source'),
        value: t('cash.receiptCategory.fromSuggestion') }] : []),
    ],
  }))
}
