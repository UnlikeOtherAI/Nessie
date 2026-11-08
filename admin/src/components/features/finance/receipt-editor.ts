import { editReceiptTaxDocument, receiptTaxIssues } from './receipt-tax-document'
import type { FinanceSession } from './finance-records'
import { selectSupplier } from './business-model'
import { getReceipt, newManualReceipt, putReceipt, receiptsForMovement, receiptMinor,
  updateReceiptDomain, validateReceipt,
  type ReceiptFields, type ReceiptRecord } from './receipt-model'

const review: Record<string, keyof ReceiptFields> = { select_285: 'type', input_286: 'supplier', input_287: 'reference', input_288: 'date',
  'supplier-tax-treatment': 'taxTreatment',
  select_289: 'currency', input_291: 'net', input_292: 'tax', input_293: 'total', select_294: 'category', input_295: 'tags' }
const edit: Record<string, keyof ReceiptFields> = { select_374: 'type', input_375: 'supplier', input_376: 'reference', input_377: 'date',
  'supplier-tax-treatment': 'taxTreatment',
  select_378: 'currency', input_380: 'net', input_381: 'tax', input_382: 'total', select_383: 'category', input_384: 'tags' }
export const receiptFields: Record<string, Record<string, keyof ReceiptFields>> = {
  receipt_review: review, receipt_edit_ready: edit, linked_receipt_edit: edit,
  receipt_manual: { select_306: 'type', input_307: 'supplier', input_308: 'reference', input_309: 'date',
    'supplier-tax-treatment': 'taxTreatment',
    select_310: 'currency', input_312: 'net', input_313: 'tax', input_314: 'total', select_315: 'category',
    input_316: 'tags', input_319: 'reason' },
  receipt_fx: { input_1992: 'total', select_1993: 'category' },
  receipt_jpy: { input_2013: 'supplier', input_2014: 'total' },
  receipt_kwd: { input_2003: 'supplier', input_2004: 'total' },
  receipt_precision_error: { input_2445: 'total' }, kwd_precision_error: { input_3498: 'total' },
  receipt_invalid: { input_2400: 'net', input_2401: 'tax', input_2402: 'total' },
  internet_review: { input_2374: 'supplier', input_2375: 'date', input_2376: 'net', input_2377: 'tax',
    input_2379: 'total', select_2380: 'category' },
  damaged_manual: { input_2977: 'supplier', input_2978: 'reference', input_2979: 'date', input_2980: 'net',
    input_2981: 'tax', input_2982: 'total', select_2983: 'category' },
  locked_manual: { input_3064: 'supplier', input_3065: 'reference', input_3066: 'net', input_3067: 'tax',
    input_3068: 'total', input_3069: 'due' },
  locked_review: { input_3008: 'supplier', input_3009: 'reference', input_3010: 'net', input_3011: 'tax',
    input_3012: 'total', input_3013: 'due' },
}
const fixed: Record<string, string[]> = {
  office: ['readonly_source', 'readonly_source_2', 'readonly_source_download', 'readonly_source_2_download',
    'permission_readonly'],
  eurotrain: ['receipt_fx', 'receipt_fx_ready', 'supplier_eurotrain'],
  tokyo: ['receipt_jpy', 'receipt_jpy_ready', 'receipt_precision_error'],
  kuwait: ['receipt_kwd', 'receipt_kwd_ready', 'kwd_precision_error'],
  harbour: ['receipt_ready', 'harbour_source', 'harbour_history', 'harbour_transaction'],
  internet: ['internet_review', 'internet_ready'],
  damaged: ['receipt_failed', 'damaged_manual', 'damaged_saved', 'damaged_review', 'damaged_ready',
    'damaged_processing', 'damaged_replace', 'damaged_original'],
  locked: ['locked_manual', 'locked_manual_review', 'locked_manual_ready', 'locked_review',
    'locked_ready', 'locked_processing', 'locked_replace', 'locked_ready_source', 'locked_source'],
  'office-email': ['office_email_review', 'office_email_ready', 'office_email_source'],
}
export const receiptIdForScreen = (screen: string, session: FinanceSession): string => {
  if (screen.startsWith('evidence_view_new')) return session.records.receipts.movementTask?.evidenceReceiptId ?? 'missing-evidence'
  if (screen.startsWith('evidence_view')) {
    const movementId = session.records.ledger.selectedMovementId
    const view = session.records.receipts.intake.sourceView
    if (view?.movementId === movementId) return view.receiptId
    const linked = receiptsForMovement(session, movementId)
    return linked.find(item => item.id === session.records.receipts.selectedId)?.id ?? linked[0]?.id ?? 'missing-evidence'
  }
  const id = Object.entries(fixed).find(([, routes]) => routes.includes(screen))?.[0]
  if (id) return id
  if (screen === 'receipt_manual') return session.records.receipts.selectedId.startsWith('manual-')
    ? session.records.receipts.selectedId : `manual-${session.records.receipts.nextId}`
  return session.records.receipts.selectedId
}
export const receiptForScreen = (screen: string, session: FinanceSession): ReceiptRecord => {
  const id = receiptIdForScreen(screen, session)
  return getReceipt(session, id) ?? newManualReceipt(id)
}
export const receiptDraftValues = (screen: string, session: FinanceSession): ReceiptFields => {
  const receipt = receiptForScreen(screen, session)
  const values = { ...session.records.receipts.drafts[receipt.id]?.values ?? receipt.values }
  // Accept retained fixture/checkpoint input at the supported command boundary as well as live typed drafts.
  for (const [id, key] of Object.entries(receiptFields[screen] ?? {})) {
    const value = session.fields[`${screen}:${id}`]
    if (value !== undefined) {
      if (key === 'supplier' && value !== values.supplier) values.supplierId = ''
      values[key] = value
    }
  }
  return values
}
export const receiptFieldValues = (screen: string, session: FinanceSession): Record<string, string> => {
  const values = receiptDraftValues(screen, session)
  return Object.fromEntries(Object.entries(receiptFields[screen] ?? {}).map(([id, key]) => [id, values[key]]))
}
export const editReceiptField = (session: FinanceSession, screen: string,
  id: string, value: string): FinanceSession | undefined => {
  const tax = editReceiptTaxDocument(session, screen, id, value)
  if (tax) return tax
  const key = receiptFields[screen]?.[id]
  if (!key) return undefined
  const receipt = receiptForScreen(screen, session)
  if (receipt.status === 'Deleted') return session
  const values = { ...receiptDraftValues(screen, session), [key]: value }
  if (key === 'supplier' && value !== receiptDraftValues(screen, session).supplier) values.supplierId = ''
  return updateReceiptDomain(session, { drafts: { ...session.records.receipts.drafts,
    [receipt.id]: { ...session.records.receipts.drafts[receipt.id], values, errors: {}, documentErrors: {} } } })
}
export const discardReceiptDraft = (session: FinanceSession, id: string): FinanceSession => {
  const drafts = { ...session.records.receipts.drafts }
  delete drafts[id]
  const clear = (entries: Record<string, string>) => Object.fromEntries(Object.entries(entries).filter(([key]) => {
    const screen = key.split(':')[0]!
    return !receiptFields[screen] || receiptIdForScreen(screen, session) !== id
  }))
  const conflict = session.records.receipts.conflicts[id]
  return updateReceiptDomain({ ...session, fields: clear(session.fields), savedFields: clear(session.savedFields) }, {
    drafts, conflicts: conflict?.status === 'selected' ? { ...session.records.receipts.conflicts,
      [id]: { ...conflict, status: 'open' } } : session.records.receipts.conflicts,
  })
}
export const commitReceipt = (session: FinanceSession, screen: string,
  ready: boolean): { session: FinanceSession; ok: boolean } => {
  const receipt = receiptForScreen(screen, session), values = receiptDraftValues(screen, session)
  if (receipt.status === 'Deleted') return { session, ok: false }
  const document = session.records.receipts.drafts[receipt.id]?.document ?? receipt.document
  const errors = validateReceipt(receipt, values, ready)
  if (document?.regime === 'standard') for (const key of ['net', 'tax'] as const) {
    if (receiptMinor(values[key], values.currency) === undefined) errors[key] = 'amount'
  }
  if (values.supplierId && !selectSupplier(session, values.supplierId)) errors.supplier = 'supplier'
  if (values.supplierId && !errors.supplier) values.supplierId = selectSupplier(session, values.supplierId)!.id
  const documentErrors = receiptTaxIssues(session, screen, values)
  if (Object.keys(errors).length || Object.keys(documentErrors).length) return { ok: false,
    session: updateReceiptDomain(session, {
    drafts: { ...session.records.receipts.drafts, [receipt.id]: {
      ...session.records.receipts.drafts[receipt.id], values, errors, documentErrors } },
  }) }
  const changed = JSON.stringify(values) !== JSON.stringify(receipt.values)
    || JSON.stringify(document) !== JSON.stringify(receipt.document)
  const status = ready ? 'Ready' : changed || receipt.status !== 'Ready' ? 'Needs review' : 'Ready'
  const history = changed || status !== receipt.status ? [{ title: ready ? 'Receipt reviewed' : 'Receipt saved',
    text: `${values.supplier} · ${values.reference} · ${values.category} · ${values.total} ${values.currency.slice(0, 3)}` },
  ...receipt.history] : receipt.history
  const saved: ReceiptRecord = { ...receipt, values, status, ...document ? { document: structuredClone(document) } : {},
    reviewMethod: screen.includes('manual') ? 'manual' : receipt.reviewMethod,
    revision: receipt.revision + (history !== receipt.history ? 1 : 0), history }
  const next = discardReceiptDraft(putReceipt(session, saved), receipt.id)
  return { ok: true, session: updateReceiptDomain(next, { selectedId: receipt.id,
    conflicts: session.records.receipts.conflicts[receipt.id]?.status === 'selected'
      ? { ...next.records.receipts.conflicts, [receipt.id]: { field: 'total', status: 'resolved' } }
      : next.records.receipts.conflicts,
    nextId: receipt.id.startsWith('manual-') && !getReceipt(session, receipt.id)
      ? session.records.receipts.nextId + 1 : session.records.receipts.nextId }) }
}
export const receiptDirty = (session: FinanceSession, screen: string): boolean => {
  if (!receiptFields[screen]) return false
  const receipt = receiptForScreen(screen, session), document = session.records.receipts.drafts[receipt.id]?.document
  return JSON.stringify(receiptDraftValues(screen, session)) !== JSON.stringify(receipt.values)
    || Boolean(document && JSON.stringify(document) !== JSON.stringify(receipt.document))
}
