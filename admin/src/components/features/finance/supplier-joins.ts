import { invoiceTaxChoices } from './tax-treatment'
import { selectSupplier, settlements, type Supplier, type SupplierId } from './business-model'
import type { FinanceSession } from './finance-records'
import { currencyCode, currencyPrecision, getReceipt, newManualReceipt, receiptMinor, updateReceiptDomain,
  type ReceiptRecord } from './receipt-model'
import { resolveFinanceCategoryForNewUse } from './settings-model'

export const supplierTaxChoices = ['Use team default', ...invoiceTaxChoices]
export const supplierCurrencyChoices = ['GBP', 'EUR', 'USD', 'CZK', 'JPY', 'KWD', 'Any currency']
export const supplierAliases = (session: FinanceSession, supplierId: SupplierId): Supplier[] => {
  const owner = selectSupplier(session, supplierId)
  return owner ? Object.values(session.records.business.suppliers).filter(item => item.mergedInto
    && selectSupplier(session, item.id)?.id === owner.id) : []
}
export const supplierDefaults = (session: FinanceSession, supplierId: SupplierId) => {
  const supplier = selectSupplier(session, supplierId)
  if (!supplier) return undefined
  const category = supplier.categoryId ? resolveFinanceCategoryForNewUse(session, supplier.categoryId) : undefined
  const teamTax = session.records.settings.preferences.taxTreatment
  return { category: category?.name ?? '', currency: supplier.currency,
    taxTreatment: supplier.tax === 'Use team default' && supplierTaxChoices.includes(teamTax) ? teamTax : supplier.tax }
}

/** Select only an explicit ID. Extracted text is a snapshot, never an identity lookup. */
export const chooseReceiptSupplier = (session: FinanceSession, receiptId: string,
  supplierId: SupplierId, useDefaults = false): FinanceSession => {
  const supplier = selectSupplier(session, supplierId)
  const saved = getReceipt(session, receiptId)
  if (!supplier || saved?.status === 'Deleted') return session
  const receipt = saved ?? newManualReceipt(receiptId)
  const values = { ...session.records.receipts.drafts[receiptId]?.values ?? receipt.values,
    supplierId: supplier.id }
  if (!useDefaults) values.supplier = supplier.name
  const unassigned = !saved || saved.revision === 0 && saved.status === 'Needs review'
    && !saved.values.supplierId && !saved.values.supplier.trim()
  if (useDefaults || unassigned) {
    const defaults = supplierDefaults(session, supplier.id)!
    values.category = defaults.category
    if (defaults.currency !== 'Any currency') values.currency = defaults.currency
    values.taxTreatment = defaults.taxTreatment
  }
  return updateReceiptDomain(session, { selectedId: receiptId, drafts: { ...session.records.receipts.drafts,
    [receiptId]: { ...session.records.receipts.drafts[receiptId], values, errors: {} } } })
}

/** One document collection: pending email copies and resolved duplicates are never counted twice. */
export const supplierDocuments = (session: FinanceSession, supplierId: SupplierId): ReceiptRecord[] => {
  const owner = selectSupplier(session, supplierId)
  return owner ? Object.values(session.records.receipts.byId).filter(receipt =>
    !['Deleted', 'Duplicate'].includes(receipt.status)
    && !(receipt.id === 'office-email' && session.records.receipts.duplicate.kind === 'pending')
    && Boolean(receipt.values.supplierId) && selectSupplier(session, receipt.values.supplierId)?.id === owner.id) : []
}

/** Document amounts by original currency; these are obligations/evidence, never cash balances. */
export const supplierDocumentTotals = (session: FinanceSession,
  supplierId: SupplierId): Record<string, number | undefined> => {
  const totals: Record<string, number | undefined> = {}
  for (const receipt of supplierDocuments(session, supplierId)) {
    const currency = currencyCode(receipt.values.currency), minor = receiptMinor(receipt.values.total, currency)
    const sum = (totals[currency] ?? 0) + (minor ?? 0) * (receipt.values.type === 'Credit note' ? -1 : 1)
    totals[currency] = minor === undefined || Object.hasOwn(totals, currency) && totals[currency] === undefined
      || !Number.isSafeInteger(sum) ? undefined : sum
  }
  // CN-1082 is the existing independent business credit, owned by OfficeLab even after purchase deletion.
  if (selectSupplier(session, supplierId)?.id === selectSupplier(session, 'office')?.id) {
    const total = (totals.GBP ?? 0) - settlements(session, 'cn1082').total
    totals.GBP = Object.hasOwn(totals, 'GBP') && totals.GBP === undefined ? undefined
      : Number.isSafeInteger(total) ? total : undefined
  }
  return totals
}
export const supplierTotalAmount = (minor: number, currency: string): number =>
  minor / 10 ** currencyPrecision(currency)
