import { taxDocumentIssues, type TaxDocumentReview } from './tax-document'
import { invoiceTaxChoices, lineTaxMinor } from './tax-treatment'
import { invoiceCreditMinor, type CreditDocument, type CreditDraft } from './credit-documents'
import { financeMovement } from './ledger-model'
import type { FinanceSession, FinanceMovement } from './finance-records'
import { documentReferenceClash } from './document-reference'

export type SupplierObligation = {
  id: 'sp224' | 'cn1082'; supplierId: string; reference: string; kind: 'bill' | 'credit'
  currency: string; totalMinor: number; issued?: string; due?: string
  originalReceiptId?: string; originalReference?: string
}

export type InvoiceId = `inv${string}`
export type InvoiceLine = {
  id: string; description: string; quantity: string; price: string; tax: string; taxAmount?: string
}
export type Invoice = {
  id: InvoiceId; customerId: 'oak'; reference: string; issued: string; due: string; currency: string
  lines: InvoiceLine[]; notes: string; status: 'draft' | 'issued' | 'cancelled'; deleted: boolean
  cancellationReason: string; history: string[]
  issuer: Record<string, string>; document?: TaxDocumentReview
}
export type SupplierId = string
export type Supplier = {
  id: SupplierId; name: string; taxNumber: string; email: string; address: string
  category: string; categoryId?: string; currency: string; tax: string; mergedInto?: SupplierId
}
export type Allocation = {
  id: string; recordId: InvoiceId | 'sp224' | 'cn1082'; movementId: string
  amount: number; kind: 'payment' | 'refund'; linked: boolean
}
export type SettlementDraft = {
  id: string; recordId: InvoiceId | 'sp224'; amount: string; date: string; account: string
  currency: string; accountId?: string; movementId?: string; allocation?: string; kind: 'payment' | 'refund'
}
export type Delivery = {
  id: string; invoiceId: InvoiceId; subject: string; message: string; recipient: string
  reference: string; currency: string; amount: number; outcome: 'sent'
  localOnly?: true; actor?: 'CFO' | 'Personal assistant'; invoice?: Invoice
}
export type BusinessRecords = {
  invoices: Record<InvoiceId, Invoice> & Record<'inv012' | 'inv013' | 'inv014' | 'inv015', Invoice>; invoiceSequence: number; selectedInvoiceId?: string
  invoiceEditors: Record<InvoiceId, { draft: Invoice; removedLines: InvoiceLine[]
    preview?: Invoice; previewOrigin?: string }>
  suppliers: Record<string, Supplier>; supplierDraft: Supplier; supplierSequence: number
  supplierObligations: Record<SupplierObligation['id'], SupplierObligation>
  supplierOrigin?: string; pickerOrigin?: string; settlement?: SettlementDraft
  selectedSupplierId?: string
  supplierPicker?: { receiptId: string; returnRoute: string }
  supplierMerge?: { sourceId: SupplierId; targetId: SupplierId }
  recoveryOrigin?: string
  allocations: Record<string, Allocation>; selectedAllocation?: string
  deliveries: Record<string, Delivery>; error?: string
  credits: Record<string, CreditDocument>; creditSequence: number; creditDraft?: CreditDraft
  historyInvoiceId?: InvoiceId
  settings: Record<string, string>; filter: { status: string; currency: string }; returnRoute?: string
}

const line = (id: string, description: string, price: string, tax = 'Zero rated'): InvoiceLine =>
  ({ id, description, quantity: '1', price, tax })
export const defaultInvoiceSettings = (): Record<string, string> => ({
  input_2473: 'Northstar Studio Ltd', input_2474: '10 Example Street, London',
  input_2475: 'GB 123 4567 89', input_2476: 'Pay to Northstar Studio using the invoice reference.',
  input_2477: 'Main account', input_2478: 'INV-', input_2479: '016',
})
const invoice = (id: InvoiceId, reference: string, amount: string, tax = 'Zero rated'): Invoice => ({
  id, customerId: 'oak', reference, issued: '2026-11-04', due: '2026-11-18', currency: 'GBP',
  lines: [line('design', 'Design services', amount, tax)], notes: '', status: 'issued', deleted: false,
  cancellationReason: '', history: [],
  issuer: defaultInvoiceSettings(),
})
export const emptySupplier = (id = ''): Supplier => ({ id, name: '', taxNumber: '', email: '', address: '',
  category: 'Office supplies', categoryId: 'office', currency: 'GBP', tax: 'Use team default' })
export const initialBusinessRecords = (): BusinessRecords => {
  const inv015 = { ...invoice('inv015', 'INV-015', '450.00', '20% VAT'), status: 'draft' as const,
    lines: [line('design', 'Design services', '450.00', '20% VAT'), line('handbook', 'Printed handbook', '60.00')] }
  return {
    invoices: { inv012: { ...invoice('inv012', 'INV-012', '300.00'),
      lines: [line('consulting', 'October consulting', '300.00')] },
    inv013: { ...invoice('inv013', 'INV-013', '300.00'), due: '2026-10-30',
      lines: [line('consulting', 'Consulting', '300.00')] },
    inv014: { ...invoice('inv014', 'INV-014', '1000.00', '20% VAT'),
      issued: '2026-11-01', due: '2026-11-15' }, inv015 },
    invoiceEditors: { inv015: { draft: structuredClone(inv015), removedLines: [] } }, invoiceSequence: 1,
    suppliers: Object.fromEntries([['office', 'OfficeLab'], ['eurotrain', 'Eurotrain'],
      ['power', 'Studio Power'], ['cafe', 'Harbour Cafe'], ['office-duplicate', 'Office Lab Ltd.']].map(([id, name]) =>
      [id, { ...emptySupplier(id), name, email: id === 'office' ? 'billing@officelab.example' : '',
        address: id === 'office' ? 'London' : '', currency: id === 'eurotrain' ? 'EUR' : 'GBP',
        category: id === 'eurotrain' ? 'Travel' : id === 'power' ? 'Utilities' : id === 'cafe' ? 'Meals' : 'Office supplies',
        categoryId: id === 'eurotrain' ? 'travel' : id === 'power' ? 'utilities' : id === 'cafe' ? 'meals' : 'office' }])),
    supplierObligations: {
      sp224: { id: 'sp224', supplierId: 'power', reference: 'SP-224', kind: 'bill', currency: 'GBP',
        totalMinor: 24000, issued: '2026-11-01', due: '2026-11-15' },
      cn1082: { id: 'cn1082', supplierId: 'office', reference: 'CN-1082', kind: 'credit', currency: 'GBP',
        totalMinor: -1200, originalReceiptId: 'office', originalReference: 'OL-1082' },
    }, supplierDraft: emptySupplier(), supplierSequence: 1, allocations: {
      'inv012-original': { id: 'inv012-original', recordId: 'inv012', movementId: 'oak012',
        amount: 30000, kind: 'payment', linked: true },
      'inv014-original': { id: 'inv014-original', recordId: 'inv014', movementId: 'oak014',
        amount: 45000, kind: 'payment', linked: true },
      'sp224-original': { id: 'sp224-original', recordId: 'sp224', movementId: 'power-original',
        amount: 10000, kind: 'payment', linked: true },
    }, credits: {}, creditSequence: 1, deliveries: {}, settings: defaultInvoiceSettings(),
    filter: { status: 'All', currency: 'All' },
  }
}

/** Structural decimal parsing: supported currencies use two minor units. No floating cash arithmetic. */
export const minorUnits = (value: string): number | undefined => {
  if (!/^\d+(\.\d{1,2})?$/.test(value.trim())) return undefined
  const [major = '', fraction = ''] = value.trim().split('.')
  const minor = Number(major) * 100 + Number(fraction.padEnd(2, '0'))
  return Number.isSafeInteger(minor) ? minor : undefined
}
export const validDate = (value: string): boolean => /^\d{4}-\d{2}-\d{2}$/.test(value)
  && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value
export const lineTotals = (item: InvoiceLine): { net: number; tax: number; total: number } => {
  const price = minorUnits(item.price) ?? 0
  const quantity = /^\d+(\.\d{1,4})?$/.test(item.quantity) ? item.quantity : '0'
  const scale = 10n ** BigInt(quantity.split('.')[1]?.length ?? 0)
  const product = BigInt(price) * BigInt(quantity.replace('.', ''))
  const net = Number((product + scale / 2n) / scale)
  const tax = item.taxAmount === undefined ? lineTaxMinor(net, item.tax) ?? 0
    : minorUnits(item.taxAmount) ?? 0
  return { net, tax, total: net + tax }
}
export const invoiceTotals = (record: Invoice) => record.lines.reduce((sum, item) => {
  const next = lineTotals(item)
  return { net: sum.net + next.net, tax: sum.tax + next.tax, total: sum.total + next.total }
}, { net: 0, tax: 0, total: 0 })
export const validateInvoice = (record: Invoice): string | undefined => {
  if (!record.reference.trim() || !validDate(record.issued) || !validDate(record.due) || record.due < record.issued) {
    return 'invoiceHeader'
  }
  if (!['GBP', 'EUR', 'USD', 'CZK'].includes(record.currency) || !record.lines.length || record.lines.some(item =>
    !item.description.trim() || !/^\d+(\.\d{1,4})?$/.test(item.quantity) || Number(item.quantity) <= 0
    || minorUnits(item.price) === undefined || item.taxAmount !== undefined && minorUnits(item.taxAmount) === undefined
    || !invoiceTaxChoices.includes(item.tax)
    || !Number.isSafeInteger(lineTotals(item).total))) return 'invoiceLine'
  const totals = invoiceTotals(record)
  if (Object.keys(taxDocumentIssues(record.document, { issueDate: record.issued, currency: record.currency,
    tax: (totals.tax / 100).toFixed(2) })).length) return 'taxDocument'
  return totals.total > 0 && Object.values(totals).every(Number.isSafeInteger) ? undefined : 'invoiceLine'
}
export const findInvoice = (session: FinanceSession, id: string): Invoice | undefined =>
  Object.hasOwn(session.records.business.invoices, id) ? session.records.business.invoices[id as InvoiceId] : undefined
export const selectInvoice = (session: FinanceSession, id: InvoiceId): Invoice => session.records.business.invoices[id]!
/** Editors belong to their invoice, separate from committed document snapshots. */
export const invoiceEditorId = (session: FinanceSession): InvoiceId =>
  (session.records.business.selectedInvoiceId ?? 'inv015') as InvoiceId
export const selectInvoiceEditor = (session: FinanceSession, id = invoiceEditorId(session)) =>
  session.records.business.invoiceEditors[id]
    ?? { draft: session.records.business.invoices[id]!, removedLines: [] as InvoiceLine[],
      preview: undefined as Invoice | undefined, previewOrigin: undefined as string | undefined }
export const updateInvoiceEditor = (session: FinanceSession,
  change: Partial<ReturnType<typeof selectInvoiceEditor>>, id = invoiceEditorId(session)): FinanceSession =>
  updateBusiness(session, { invoiceEditors: { ...session.records.business.invoiceEditors,
    [id]: { ...selectInvoiceEditor(session, id), ...change } } })
export const invoiceReferenceClash = (session: FinanceSession, record: Invoice): boolean =>
  documentReferenceClash(session, record.reference, record.id)
/** Aliases retain their source profile; every ownership read resolves the retained ID. */
export const selectSupplier = (session: FinanceSession, id: SupplierId): Supplier | undefined => {
  const seen = new Set<string>()
  let record = session.records.business.suppliers[id]
  while (record?.mergedInto && !seen.has(record.id)) {
    seen.add(record.id)
    record = session.records.business.suppliers[record.mergedInto]
  }
  return record?.mergedInto ? undefined : record
}
export const settlements = (session: FinanceSession, recordId: Allocation['recordId']) => {
  const allocations = Object.values(session.records.business.allocations).filter(item => item.recordId === recordId)
  const paid = allocations.filter(item => item.linked && item.kind === 'payment').reduce((sum, item) => sum + item.amount, 0)
  const refunded = allocations.filter(item => item.linked && item.kind === 'refund').reduce((sum, item) => sum + item.amount, 0)
  const record = recordId.startsWith('inv') ? selectInvoice(session, recordId as InvoiceId) : undefined
  const total = record ? invoiceTotals(record).total
    : Math.abs(session.records.business.supplierObligations[recordId as SupplierObligation['id']].totalMinor)
  const credit = record ? invoiceCreditMinor(session, record.id) : 0
  const due = record?.status === 'cancelled' ? 0 : Math.max(0, total - paid - credit)
  return { total, paid, refunded, credit, due, refundable: Math.max(0, paid + credit - total - refunded), allocations }
}
export const invoiceStatus = (session: FinanceSession, record: Invoice): string => {
  if (record.status === 'draft') return 'Draft'
  if (record.status === 'cancelled') return 'Cancelled'
  const balance = settlements(session, record.id)
  if (balance.credit) return balance.due ? 'Partially credited' : 'Credited'
  return balance.due === 0 ? 'Paid' : balance.paid ? 'Partially paid' : record.due < '2026-11-07' ? 'Overdue' : 'Issued'
}
export const updateBusiness = (session: FinanceSession, change: Partial<BusinessRecords>): FinanceSession =>
  ({ ...session, records: { ...session.records, business: { ...session.records.business, ...change } } })
export const movementAllocationBalance = (session: FinanceSession, movementId: string) => {
  const movement = financeMovement(session, movementId)
  const cash = movement ? Math.round(Math.abs(Number(movement.amount)) * 100) : 0
  const allocated = Object.values(session.records.business.allocations).filter(item => item.linked
    && item.movementId === movementId).reduce((sum, item) => sum + item.amount, 0)
  return { cash, allocated, unallocated: Math.max(0, cash - allocated) }
}

/** Existing candidate cash belongs in the canonical ledger before any allocation. */
export const businessSeedMovements = (): Record<string, FinanceMovement> => Object.fromEntries([
  ['oak012', 'Oak & Co', 'INV-012', '300.00'],
  ['oak014', 'Oak & Co', 'INV-014', '450.00'], ['oak014-existing', 'Oak & Co', 'INV-014 balance', '750.00'],
  ['oak014-overage', 'Oak & Co', 'INV-014 receipt', '800.00'], ['oak013-existing', 'Oak & Co', 'INV-013', '300.00'],
  ['power-original', 'Studio Power', 'SP224A', '-100.00'], ['power-sp224b', 'Studio Power', 'SP224B', '-140.00'],
  ['oak-refund450', 'Oak & Co', 'INV-014 refund', '-450.00'],
  ['oak-refund1200', 'Oak & Co', 'INV-014 refund', '-1200.00'], ['office-refund', 'OfficeLab', 'CN-1082', '12.00'],
].map(([id, payee, reference, amount]) => [id, { id, payee, reference, amount,
  date: id === 'oak014' ? '2026-11-01' : id === 'power-original' ? '2026-11-03' : '2026-11-04',
  currency: 'GBP', account: 'Main account', category: id === 'office-refund' ? 'Office supplies'
    : payee === 'Studio Power' ? 'Utilities' : 'Client income',
  kind: id?.includes('refund') ? 'refund' : payee === 'Studio Power' ? 'expense' : 'income' }]))
