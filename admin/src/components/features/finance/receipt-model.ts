import type { FinanceSession } from './finance-records'
import { initialReceiptIntake, type ReceiptIntake } from './intake-model'
import { financeMovement } from './ledger-model'
import type { SupplierId } from './business-model'
import { receiptDecimal, roundReceiptMinor } from './receipt-decimal'

export type ReceiptFields = {
  type: string; supplier: string; supplierId: SupplierId; taxTreatment: string
  reference: string; date: string; currency: string
  net: string; tax: string; total: string; category: string; tags: string; reason: string; due: string
}
export type ReceiptLine = { id: string; description: string; quantity: string; price: string; tax: string }
export type ReceiptStatus = 'Needs review' | 'Ready' | 'Processing' | 'Failed' | 'Duplicate' | 'Deleted'
export type ReceiptDelivery = {
  id: string; sourceRevision: number; values: ReceiptFields; status: 'uncertain' | 'created' | 'failed'
  sourceId?: string; filename?: string; connectionId?: string; actor?: 'CFO' | 'Personal assistant'; localOnly?: true
  connectionReviewed?: true
}
export type ReceiptSource = { id: string; filename: string; pages: string[]; available: boolean
  blob?: Blob; mime?: string; size?: number; lastModified?: number; origin?: 'picked' | 'capture' | 'upload' | 'email'
}
export type ReceiptRecord = {
  id: string; values: ReceiptFields; status: ReceiptStatus; sources: ReceiptSource[]; sourceId?: string
  reviewMethod: 'source' | 'manual'
  movementId?: string; lines: ReceiptLine[]; revision: number; history: { title: string; text: string }[]
  delivery?: ReceiptDelivery; deliveryHistory?: ReceiptDelivery[]
}
export type ReceiptDraft = { values: ReceiptFields; errors: Partial<Record<keyof ReceiptFields, string>> }
export type ReceiptLineEditor = { line: ReceiptLine; net?: string; errors: Record<string, string> }
export type ReceiptDomain = {
  intake: ReceiptIntake
  byId: Record<string, ReceiptRecord>; drafts: Record<string, ReceiptDraft>; selectedId: string; nextId: number
  duplicate: { kind: 'pending' | 'duplicate' | 'separate'; canonicalId: string; reason: string; revision: number }
  decisionDraft?: { canonicalId: string; reason: string }
  lineEditors: Record<string, ReceiptLineEditor>
  pendingLeave?: { receiptId: string; screen: string; destination: string }
  captureDraft?: string[]
  conflicts: Record<string, { field: 'total' | 'tags'; status: 'open' | 'selected' | 'resolved' }>
  errors: Record<string, string>
  filter?: { supplier: string; from: string; to: string; type: string
    source: string; currency: string; category: string }
  bulkResult?: { updated: string[]; unchanged: string[]; category: string }
  movementTask?: { receiptId: string; mode: 'create' | 'choose'; returnRoute: string; evidenceReceiptId?: string
    selectedMovementId?: string; draftId?: string }
  sourceTask?: { receiptId: string; mode: 'attach' | 'replace'; returnRoute: string; sourceView?: ReceiptIntake['sourceView'] }
}
const base: ReceiptFields = { type: 'Receipt', supplier: 'OfficeLab', reference: 'OL-1082', date: '2026-11-02',
  supplierId: 'office', taxTreatment: 'Use team default',
  currency: 'GBP — British pound', net: '100.00', tax: '20.00', total: '120.00', category: 'Office supplies',
  tags: 'Studio, November', reason: '', due: '' }
const record = (id: string, values: Partial<ReceiptFields>, status: ReceiptStatus = 'Needs review',
  filename = `${id}.pdf`, pages = ['front'], origin: ReceiptSource['origin'] = 'upload'): ReceiptRecord => ({
  id, values: { ...base, ...values }, status,
  sources: [{ id: `${id}-original`, filename, pages, available: true, origin }], sourceId: `${id}-original`,
  lines: [], revision: 0, history: [], reviewMethod: 'source' })

export const initialReceiptDomain = (): ReceiptDomain => ({
  intake: initialReceiptIntake(),
  byId: {
    office: { ...record('office', {}, 'Needs review', 'OfficeLab.pdf', ['front', 'items']), movementId: 'office',
      lines: [{ id: 'office-paper', description: 'Paper', quantity: '2', price: '50.00', tax: '20%' }] },
    'office-email': record('office-email', {}, 'Needs review', 'OfficeLab-email.pdf', ['front', 'items'], 'email'),
    harbour: { ...record('harbour', { supplier: 'Harbour Cafe', supplierId: 'cafe', reference: 'HC-018', date: '2026-11-01',
      net: '20.50', tax: '4.10', total: '24.60', category: 'Meals', tags: '' },
    'Ready', 'harbour.pdf', ['front'], 'email'), movementId: 'harbour' },
    eurotrain: { ...record('eurotrain', { supplier: 'Eurotrain', supplierId: 'eurotrain', reference: 'ET-432', date: '2026-11-01',
      currency: 'EUR — Euro', net: '', tax: '', total: '49.00', category: 'Travel', tags: 'Travel, Client visit' },
    'Needs review', 'eurotrain.pdf', ['front'], 'email'), revision: 1 },
    tokyo: record('tokyo', { supplier: 'Tokyo Stationery', supplierId: '', reference: '', currency: 'JPY — Japanese yen',
      net: '', tax: '', total: '1200', tags: '' }),
    kuwait: record('kuwait', { supplier: 'Kuwait Supplies', supplierId: '', reference: '', currency: 'KWD — Kuwaiti dinar',
      net: '', tax: '', total: '12.345', tags: '' }),
    internet: record('internet', { supplier: 'Studio internet', supplierId: '', reference: 'Internet', date: '2026-10-28',
      net: '40.00', tax: '8.00', total: '48.00', category: 'Utilities', tags: '' }),
    damaged: record('damaged', { supplier: 'Paper Depot', supplierId: '', reference: 'PD-493', date: '2026-10-29',
      net: '62.50', tax: '12.50', total: '75.00', tags: '' }, 'Failed', 'Damaged_scan.pdf'),
    locked: record('locked', { type: 'Supplier invoice', supplier: 'Riverside Repairs', supplierId: '', reference: 'RR-023',
      net: '150.00', tax: '30.00', total: '180.00', due: '2026-11-20', tags: '' }, 'Failed', 'Locked_invoice.pdf'),
  }, drafts: {}, selectedId: 'office', nextId: 1, duplicate: { kind: 'pending', canonicalId: 'office', reason: '', revision: 0 },
  conflicts: { office: { field: 'total', status: 'open' }, eurotrain: { field: 'tags', status: 'open' } }, errors: {}, lineEditors: {},
})
export const getReceipt = (session: FinanceSession, id: string): ReceiptRecord | undefined =>
  session.records.receipts.byId[id]
export const receiptsForMovement = (session: FinanceSession, movementId: string): ReceiptRecord[] =>
  Object.values(session.records.receipts.byId).filter(item => item.status !== 'Deleted' && item.movementId === movementId)
export const receiptMovementId = (session: FinanceSession, receiptId: string): string | undefined =>
  getReceipt(session, receiptId)?.movementId
export const updateReceiptDomain = (session: FinanceSession, patch: Partial<ReceiptDomain>): FinanceSession => ({
  ...session, records: { ...session.records, receipts: { ...session.records.receipts, ...patch } },
})
export const putReceipt = (session: FinanceSession, receipt: ReceiptRecord): FinanceSession =>
  updateReceiptDomain(session, { byId: { ...session.records.receipts.byId, [receipt.id]: receipt } })
export const setReceiptLineEditor = (session: FinanceSession, receiptId: string,
  editor: ReceiptLineEditor | undefined): FinanceSession => {
  const lineEditors = { ...session.records.receipts.lineEditors }
  if (editor) lineEditors[receiptId] = editor
  else delete lineEditors[receiptId]
  return updateReceiptDomain(session, { lineEditors })
}
/** Evidence associations reference the shared ledger. No cash is copied into receipt storage. */
export const associateReceiptMovement = (session: FinanceSession, receiptId: string,
  movementId: string | undefined): FinanceSession => {
  const receipt = getReceipt(session, receiptId)
  if (!receipt || ['Deleted', 'Duplicate'].includes(receipt.status) || movementId && !financeMovement(session, movementId)
    || receipt.movementId === movementId) return session
  return putReceipt(session, { ...receipt, movementId })
}
export const receiptSourceAvailable = (session: FinanceSession, receiptId: string, sourceId?: string): boolean => {
  const receipt = getReceipt(session, receiptId)
  return Boolean(receipt && receipt.status !== 'Deleted'
    && receipt.sources.some(source => source.id === (sourceId ?? receipt.sourceId) && source.available))
}
export const newManualReceipt = (id: string): ReceiptRecord => ({ ...record(id, { supplier: '', supplierId: '', reference: '',
  net: '', tax: '', total: '', tags: '' }), sources: [], sourceId: undefined, reviewMethod: 'manual' })
export const currencyCode = (value: string): string => value.slice(0, 3)
export const currencyPrecision = (currency: string): number => currencyCode(currency) === 'JPY' ? 0
  : currencyCode(currency) === 'KWD' ? 3 : 2
/** Decimal grammar is structural input validation, never natural-language intent detection. */
export const receiptMinor = (value: string, currency: string): number | undefined => {
  const places = currencyPrecision(currency), text = value.trim()
  if (!/^\d+(?:\.\d+)?$/.test(text) || (text.split('.')[1]?.length ?? 0) > places) return undefined
  const [whole, fraction = ''] = text.split('.')
  const integer = Number(`${whole}${fraction.padEnd(places, '0')}`)
  return Number.isSafeInteger(integer) ? integer : undefined
}
export const receiptMoney = (value: string, currency: string): string => value.trim() === '' ? '—'
  : new Intl.NumberFormat('en-GB', { style: 'currency', currency: currencyCode(currency) }).format(Number(value))
export const receiptLineTotals = (line: ReceiptLine,
  currency: string): { net: number; tax?: number; total?: number } | undefined => {
  const price = receiptMinor(line.price, currency), quantity = receiptDecimal(line.quantity, 6)
  if (price === undefined || !quantity || quantity.numerator === 0n) return undefined
  // Round each line's net once; round its tax from that committed net, then add the two integer amounts.
  const net = roundReceiptMinor(BigInt(price) * quantity.numerator, quantity.denominator)
  if (net === undefined) return undefined
  const rates: Record<string, string> = { 'Standard VAT': '20', 'Zero rated': '0', Exempt: '0' }
  const percent = /^(\d+(?:\.\d{1,4})?)%$/.exec(line.tax)
  const rateText = percent?.[1] ?? rates[line.tax]
  const rate = rateText === undefined ? undefined : receiptDecimal(rateText, 4)
  if (!rate || rate.numerator > 100n * rate.denominator) return { net }
  const tax = roundReceiptMinor(BigInt(net) * rate.numerator, 100n * rate.denominator)
  if (tax === undefined) return undefined
  const total = roundReceiptMinor(BigInt(net) + BigInt(tax), 1n)
  return total === undefined ? undefined : { net, tax, total }
}
export const validateReceipt = (receipt: ReceiptRecord, values: ReceiptFields, ready: boolean): ReceiptDraft['errors'] => {
  const errors: ReceiptDraft['errors'] = {}
  if (!values.supplier.trim()) errors.supplier = 'required'
  if (!/^\d{4}-\d{2}-\d{2}$/.test(values.date) || !Number.isFinite(Date.parse(values.date))
    || new Date(values.date).toISOString().slice(0, 10) !== values.date) errors.date = 'date'
  if (values.due && (!/^\d{4}-\d{2}-\d{2}$/.test(values.due) || !Number.isFinite(Date.parse(values.due))
    || new Date(values.due).toISOString().slice(0, 10) !== values.due)) errors.due = 'date'
  if (!['GBP', 'EUR', 'USD', 'CZK', 'JPY', 'KWD'].includes(currencyCode(values.currency))) errors.currency = 'currency'
  for (const key of ['net', 'tax', 'total'] as const) {
    if (values[key].trim() && receiptMinor(values[key], values.currency) === undefined) errors[key] = 'amount'
  }
  if (ready && !values.total.trim()) errors.total = 'required'
  const amounts = [values.net, values.tax, values.total].map(value => receiptMinor(value, values.currency))
  if (amounts.every(value => value !== undefined) && amounts[0]! + amounts[1]! !== amounts[2]) errors.total = 'totals'
  if (ready && receipt.lines.length) {
    const totals = receipt.lines.map(line => receiptLineTotals(line, values.currency))
    if (totals.some(total => total?.total === undefined)) errors.total = 'lineTax'
    else if ((['total', 'net', 'tax'] as const).some(key => values[key].trim()
      && totals.reduce((sum, total) => sum + BigInt(total![key]!), 0n)
        !== BigInt(receiptMinor(values[key], values.currency) ?? -1))) errors.total = 'lines'
  }
  return errors
}
