import type { FinanceCashReceiptDetail } from '@nessie/schemas/finance-cash'
import type { FinanceCashReceiptCategory } from '@nessie/schemas/finance-cash-receipt-category'
import type { FinanceFact, FinanceFormField, FinanceOption } from '../../lib/interface/catalogue.generated'
import { formatNativeSummaryAmount } from '../finance-native-summary/presentation'

export type CategoryText = (key: string, values?: Record<string, string>) => string

/** A receipt with no category and no reading of its current input is read without being asked. */
export const cashReceiptSuggestionDue = (view: FinanceCashReceiptCategory) =>
  view.editable && !view.applied && !view.blocked && !view.suggestion?.current

const blockedKey = { no_categories: 'noCategories', no_model: 'noModel',
  manual_xml: 'manualXml', model_cannot_read_images: 'noPictures' } as const

/** Where the original and the entered facts disagree, so a person can check the right one. */
function differences(view: FinanceCashReceiptCategory, receipt: FinanceCashReceiptDetail,
  locale: string, t: CategoryText) {
  // Only a reading of the current input is compared; an earlier one is waiting to be replaced.
  const read = view.suggestion?.current ? view.suggestion.read : undefined
  if (!read || !view.editable) return []
  const money = (value: { amount: string; currency: string }) =>
    formatNativeSummaryAmount(value.amount, locale) + ' ' + value.currency
  const date = (value: string) => new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone: 'UTC' })
    .format(new Date(value + 'T00:00:00Z'))
  const amountDiffers = read.money && (read.money.amount !== receipt.money.amount
    || read.money.currency !== receipt.money.currency)
  return [
    ...(amountDiffers ? [t('cash.receiptCategory.amountDiffers',
      { read: money(read.money!), entered: money(receipt.money) })] : []),
    ...(read.date && read.date !== receipt.date ? [t('cash.receiptCategory.dateDiffers',
      { read: date(read.date), entered: date(receipt.date) })] : []),
  ]
}

export type CashReceiptCategoryModel = {
  title: string
  /** The category in force. Absent while there is none to show. */
  facts: FinanceFact[]
  messages: string[]
  /** Checks the person should make against the original. */
  warnings: string[]
  /** The proposed category and what led to it; accepting it is one press. */
  suggestion?: { category: FinanceOption; reason: string | null; acceptLabel: string; headline: string }
  /** Choose or correct. Absent when the person cannot change the category here. */
  picker?: { field: FinanceFormField; openLabel: string; submitLabel: string }
  reading: boolean
  retry: boolean
  addCategories: boolean
}

export function cashReceiptCategoryModel(view: FinanceCashReceiptCategory, receipt: FinanceCashReceiptDetail,
  locale: string, t: CategoryText): CashReceiptCategoryModel | null {
  const { applied, suggestion } = view
  if (!view.editable && !applied && !view.split && !suggestion?.category) return null
  const title = t('cash.receiptCategory.title')
  const current = suggestion?.current && !applied && view.editable && !view.blocked ? suggestion : undefined
  const proposed = suggestion?.current && !applied ? suggestion.category : null
  const options = view.categories.map(category => ({ id: category.id, label: category.name }))
  // The empty choice removes a category that is set, and is only a prompt while there is none.
  const empty = { id: '', label: t(applied ? 'cashLabels.uncategorized' : 'cash.choose') }
  const messages: string[] = []
  if (view.split) messages.push(t('cash.receiptCategory.split'))
  else if (!applied && view.blocked) messages.push(t('cash.receiptCategory.' + blockedKey[view.blocked]))
  else if (current?.state === 'no_match') messages.push(t('cash.receiptCategory.noMatch'))
  else if (current?.state === 'unreadable') messages.push(t('cash.receiptCategory.unreadable'))
  else if (current?.state === 'failed') messages.push(t('cash.receiptCategory.failed'))
  if (applied && !view.entryId && view.editable) messages.push(t('cash.receiptCategory.carried'))
  return {
    title,
    facts: applied ? [{ label: title, value: applied.archived
      ? applied.name + ' · ' + t('cashLabels.archived') : applied.name }] : [],
    messages,
    warnings: differences(view, receipt, locale, t),
    ...(proposed && { suggestion: { category: { id: proposed.id, label: proposed.name },
      headline: t('cash.receiptCategory.suggested', { category: proposed.name }),
      acceptLabel: t('cash.receiptCategory.use', { category: proposed.name }),
      reason: suggestion!.reason } }),
    ...(view.editable && options.length > 0 && { picker: {
      field: { id: 'category', label: t('cashLabels.category'), control: 'choice' as const, required: !applied,
        value: applied && !applied.archived ? applied.id : '', options: [empty, ...options] },
      openLabel: t(applied ? 'cash.receiptCategory.change' : proposed
        ? 'cash.receiptCategory.chooseAnother' : 'cash.receiptCategory.choose'),
      submitLabel: t('cash.receiptCategory.save'),
    } }),
    reading: current?.state === 'running',
    retry: current?.state === 'failed',
    addCategories: view.editable && !applied && view.blocked === 'no_categories',
  }
}
