import { FinanceCashReceiptDetailSchema, type FinanceCashReceiptDetail, type FinanceCashReceiptSnapshot } from '@nessie/schemas/finance-cash'
import { useApiClient } from '../../providers/ApiClientProvider'
import { useFinancePageAdmission, useFinancePageRead } from '../finance-page-read'
import type { FinanceFact, FinanceFactGroup } from '../../lib/interface/catalogue.generated'
import { formatNativeSummaryAmount } from '../finance-native-summary/presentation'
import { cashPagePath, type CashText } from './presentation'

export const cashReceiptPath = (id: string) => cashPagePath('receipts') + '/' + id
export const cashReceiptOriginalPath = (id: string) => '/api/finance/cash/receipts/' + id + '/original'

export function useCashReceipt(id: string, page: number, enabled: boolean) {
  const api = useApiClient()
  const admission = useFinancePageAdmission()
  return useFinancePageRead(['cashReceipt', id, page], async () => {
    const result = FinanceCashReceiptDetailSchema.parse(await api.get('/api/finance/cash/receipts/' + id + '?page=' + page))
    if (result.organizationId !== admission.organizationId || result.teamId !== admission.teamId
      || result.id !== id || result.historyPage !== page) throw new Error('Cash receipt scope mismatch')
    return result
  }, enabled)
}

export type ReceiptAction = 'editReceipt' | 'postReceipt' | 'voidReceipt'
export function cashReceiptActions(receipt: FinanceCashReceiptDetail): ReceiptAction[] {
  if (receipt.payableBill || !receipt.write || receipt.status === 'voided') return []
  if (receipt.status === 'unposted') return ['postReceipt', 'editReceipt', 'voidReceipt']
  return receipt.movement?.matched ? [] : ['voidReceipt']
}

export function cashReceiptFacts(record: FinanceCashReceiptSnapshot, locale: string, t: CashText): FinanceFact[] {
  const dates = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone: 'UTC' })
  return [
    { label: t('cash.description'), value: record.label },
    { label: t('cash.date'), value: dates.format(new Date(record.date + 'T00:00:00Z')) },
    { label: t('cash.amount'), value: formatNativeSummaryAmount(record.money.amount, locale) + ' ' + record.money.currency },
    ...(record.supplier ? [{ label: t('cash.supplier'), value: record.supplier }] : []),
    ...(record.receiptNumber ? [{ label: t('cash.receiptNumber'), value: record.receiptNumber }] : []),
  ]
}

export function cashReceiptHistory(receipt: FinanceCashReceiptDetail, locale: string, t: CashText): FinanceFactGroup[] {
  const time = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' })
  return receipt.history.map(event => ({
    id: String(event.revision),
    title: t('cash.receiptHistory.' + event.kind),
    facts: [
      { label: t('cash.receiptHistory.recordedAt'), value: time.format(new Date(event.recordedAt)) },
      ...(event.kind === 'voided' ? [{ label: t('cash.reason'), value: event.reason }] : []),
      ...(event.kind === 'edited' ? cashReceiptFacts(event.previous, locale, t) : []),
    ],
  }))
}
