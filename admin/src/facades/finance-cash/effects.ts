import type { FinanceCashEffectReview } from '@nessie/schemas/finance-cash'
import type { FinanceFact, FinanceFactGroup, FinanceTableModel } from '../../lib/interface/catalogue.generated'
import { formatNativeSummaryAmount } from '../finance-native-summary/presentation'
import type { CashText } from './presentation'

const kind = { entry: 'entry', transferOut: 'transfer', transferIn: 'transfer', fee: 'transferFee', reversal: 'reversal' } as const

export function cashEffectReviewModel(review: FinanceCashEffectReview, locale: string, t: CashText) {
  const { command, opening, receiptSource, movements, supplier, category } = review
  const dateFormat = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone: 'UTC' })
  const date = (day: string) => dateFormat.format(new Date(day + 'T00:00:00Z'))
  const money = (amount: { currency: string; amount: string }) =>
    `${formatNativeSummaryAmount(amount.amount, locale)} ${amount.currency}`
  const title = t('cash.action.' + command.action)
  const facts: FinanceFact[] = []
  if (opening) facts.push({ label: t('cash.name'), value: opening.name },
    { label: t('cash.date'), value: date(opening.date) }, { label: t('cash.opening'), value: money(opening.money) })
  if ('description' in command) facts.push({ label: t('cash.description'), value: command.description })
  if (supplier) facts.push({ label: t('cash.supplier'), value: supplier.name })
  if (category) facts.push({ label: t('cash.category'), value: category.name })
  if (command.action === 'voidReceipt' && receiptSource) facts.push(
    { label: t('cash.receipt'), value: receiptSource.label }, { label: t('cash.amount'), value: money(receiptSource.money) },
    { label: t('cash.date'), value: date(receiptSource.date) }, { label: t('cash.reason'), value: command.reason })
  const group: FinanceFactGroup = { id: 'cash-effect', title, facts }
  const table: FinanceTableModel = { title: t('menu.transactions'), emptyLabel: t('cash.empty'),
    columns: [{ id: 'account', label: t('cash.account'), numeric: false },
      { id: 'date', label: t('cash.date'), numeric: false }, { id: 'kind', label: t('cash.kindLabel'), numeric: false },
      { id: 'amount', label: t('cash.amount'), numeric: true }],
    rows: movements.map((movement, index) => ({ id: movement.sourceId ?? String(index),
      cells: [movement.accountName, date(movement.date), t('cash.kind.' + kind[movement.role]), money(movement.money)] })),
  }
  return { group, table }
}
