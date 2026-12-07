import type { FinancePayablePage, UnpaidBillPage } from '@nessie/schemas/finance-payables'
import type { FinanceMoney } from '@nessie/schemas/finance-money'
import type { FinanceFactGroup, FinanceTableModel, FinanceWorkspaceModel } from '../../lib/interface/catalogue.generated'
import { type CashText, cashRecordPath } from '../finance-cash/presentation'
import { formatNativeSummaryAmount } from '../finance-native-summary/presentation'

export const payablePath = (supplierId: string, billId?: string) =>
  cashRecordPath('suppliers', supplierId) + (billId ? '?bill=' + encodeURIComponent(billId) : '')

export const unpaidBillsPath = cashRecordPath('suppliers', 'bills')

function payableFormats(locale: string) {
  const format = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone: 'UTC' })
  return {
    date: (day: string) => format.format(new Date(day + 'T00:00:00Z')),
    money: (value: { currency: FinanceMoney['currency']; amount: string }) =>
      formatNativeSummaryAmount(value.amount, locale) + ' ' + value.currency,
  }
}

export function payableBalances(balances: FinancePayablePage['balances'], locale: string, t: CashText) {
  const { money } = payableFormats(locale)
  return balances.map(balance => ({
    label: t('payables.outstanding') + ' (' + balance.currency + ')', value: money(balance),
  }))
}

export function payableListTable(
  data: FinancePayablePage | UnpaidBillPage, locale: string, t: CashText,
): FinanceTableModel {
  const { date, money } = payableFormats(locale)
  const teamList = !('supplier' in data)
  const labels = ['cash.reference', ...(teamList ? ['cash.supplier'] : []),
    'payables.dueOn', 'cash.amount', 'payables.outstanding']
  return { title: t(teamList ? 'payables.unpaidBills' : 'payables.bills'), emptyLabel: t('cash.empty'),
    columns: labels.map(id => ({ id, label: t(id), numeric: id === 'cash.amount' || id === 'payables.outstanding' })),
    rows: data.bills.map(item => {
      const reference = 'voidedOn' in item && item.voidedOn ? item.reference + ' · ' + t('cash.voided') : item.reference
      return { id: item.id, openLabel: reference, cells: [reference, ...('supplierName' in item ? [item.supplierName] : []),
        date(item.dueOn), money(item.total), money(item.due)] }
    }),
  }
}

export function payableWorkspaceModel(data: FinancePayablePage, locale: string, t: CashText) {
  const bill = data.selectedBill
  const { date, money } = payableFormats(locale)
  const fact = (key: string, value: string) => ({ label: t(key), value })
  const supplier: FinanceFactGroup = { id: 'supplier', title: t('cash.supplier'), facts: [
    ...(data.supplier.reference ? [fact('cash.reference', data.supplier.reference)] : []),
    ...payableBalances(data.balances, locale, t),
  ] }
  const record: FinanceFactGroup | undefined = bill ? { id: 'bill', title: t('payables.billDetailsLabel'), facts: [
    fact('cash.supplier', data.supplier.name), fact('payables.issuedOn', date(bill.issuedOn)),
    fact('payables.dueOn', date(bill.dueOn)), fact('cash.amount', money(bill.total)),
    fact('payables.outstanding', money(bill.due)),
    ...(bill.voidedOn ? [fact('cash.status', t('cash.voided') + ' · ' + date(bill.voidedOn))] : []),
  ] } : undefined
  const title = bill?.reference ?? data.supplier.name
  const canAdjust = bill ? /[1-9]/.test(bill.due.amount) : false
  const actions = data.write ? bill ? [
    ...(canAdjust ? ['payment', 'credit'] : []), ...(bill.canVoid ? ['voidBill'] : []),
  ] : ['bill'] : []
  const labels = ['cash.reference', 'cash.kindLabel', 'cash.date', 'cash.amount', 'payables.actions']
  const workspace: FinanceWorkspaceModel = {
    title, actions: actions.map(id => ({ id, label: t('payables.' + id) })),
    table: bill ? { title: t('payables.activity'), emptyLabel: t('cash.empty'),
      columns: labels.map((label, index) => ({ id: label, label: t(label), numeric: index === 3 })),
      rows: bill.adjustments.map(item => {
        const kind = item.allocation ? item.kind === 'reversal' ? 'detachedDebit' : 'linkedDebit' : item.kind
        return { id: item.id, openLabel: item.reference,
          cells: [item.reference, [t('payables.kind.' + kind), item.reversesReference].filter(Boolean).join(' · '),
            date(item.date), money(item.money), ''] }
      }),
    } : payableListTable(data, locale, t),
  }
  return { workspace, facts: record ?? supplier,
    source: bill?.sourceReceiptId ? {
      label: t('payables.source'), path: cashRecordPath('receipts', bill.sourceReceiptId),
    } : null,
    adjustmentActions: bill?.adjustments.map(item => ({ id: item.id, label: item.reference, allocation: item.allocation,
      cashPath: item.entryId ? cashRecordPath('transactions', item.entryId) : null,
      reversal: item.canReverse ? (item.kind === 'credit' ? 'reverseCredit' as const : 'reversal' as const) : null })) ?? [] }
}
