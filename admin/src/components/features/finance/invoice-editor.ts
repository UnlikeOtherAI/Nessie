import { editInvoiceTaxDocument, invoiceTaxFieldValues } from './invoice-tax-document'
import { taxDocumentIssues } from './tax-document'
import { invoiceTotals, lineTotals, minorUnits, updateBusiness, validDate, validateInvoice,
  findInvoice, invoiceEditorId, selectInvoiceEditor, updateInvoiceEditor, invoiceReferenceClash,
  type Invoice, type InvoiceLine, type InvoiceId } from './business-model'
import type { FinanceSession, FinanceCommand, FinanceTransition } from './finance-records'
import { invoiceDeliveryFieldErrors } from './invoice-delivery-presentation'
import { documentReferenceClash } from './document-reference'

type LineField = keyof Pick<InvoiceLine, 'description' | 'quantity' | 'price' | 'tax' | 'taxAmount'>
const headerFields: Record<string, keyof Pick<Invoice, 'reference' | 'issued' | 'due' | 'currency' | 'notes'>> = {
  input_930: 'reference', input_931: 'issued', input_932: 'due', select_934: 'currency', 'finance-invoice-notes': 'notes',
}
const lines: Record<string, [string, LineField]> = {
  input_935: ['design', 'description'], input_936: ['design', 'quantity'], input_937: ['design', 'price'],
  select_939: ['design', 'tax'], input_2076: ['design', 'description'], input_2077: ['design', 'quantity'],
  input_2078: ['design', 'price'], select_2080: ['design', 'tax'], input_2083: ['handbook', 'description'],
  input_2084: ['handbook', 'quantity'], input_2085: ['handbook', 'price'], select_2087: ['handbook', 'tax'],
  input_3423: ['handbook', 'description'], input_3424: ['handbook', 'quantity'], input_3425: ['handbook', 'price'],
  input_3460: ['design', 'description'], input_3461: ['design', 'price'], input_3462: ['design', 'taxAmount'],
}
export const invoiceEditorScreens = ['invoice_new', 'invoice_lines', 'invoice_design_edit', 'invoice_remainder_edit']
export const invoiceFieldValues = (screen: string, session: FinanceSession): Record<string, string> => {
  if (!invoiceEditorScreens.includes(screen)) return screen === 'invoice_settings' ? session.records.business.settings : {}
  const draft = selectInvoiceEditor(session).draft
  return { ...invoiceTaxFieldValues(session),
    ...Object.fromEntries(Object.entries(headerFields).map(([id, key]) => [id, String(draft[key])])),
    ...Object.fromEntries(Object.entries(lines).flatMap(([id, [lineId, key]]) => {
      const item = draft.lines.find(value => value.id === lineId)
      return item ? [[id, key === 'taxAmount' ? item.taxAmount ?? (lineTotals(item).tax / 100).toFixed(2) : item[key] ?? '']] : []
    })) }
}
export const invoiceFieldErrors = (screen: string, session: FinanceSession): Record<string, string> => {
  if (!invoiceEditorScreens.includes(screen)) return invoiceDeliveryFieldErrors(screen, session)
  if (!session.records.business.error) return {}
  const record = selectInvoiceEditor(session).draft

  const errors: Record<string, string> = taxDocumentIssues(record.document, { issueDate: record.issued,
    currency: record.currency, tax: (invoiceTotals(record).tax / 100).toFixed(2) })
  if (!record.reference.trim()) errors.input_930 = 'invoiceHeader'
  if (invoiceReferenceClash(session, record)) errors.input_930 = 'invoiceReferenceClash'
  if (!validDate(record.issued)) errors.input_931 = 'invoiceHeader'
  if (!validDate(record.due) || record.due < record.issued) errors.input_932 = 'invoiceHeader'
  for (const [id, [lineId, key]] of Object.entries(lines)) {
    const item = record.lines.find(value => value.id === lineId)
    if (!item) continue
    if (key === 'description' && !item.description.trim()
      || key === 'quantity' && (!/^\d+(\.\d{1,4})?$/.test(item.quantity) || Number(item.quantity) <= 0)
      || key === 'price' && minorUnits(item.price) === undefined
      || key === 'taxAmount' && item.taxAmount !== undefined && minorUnits(item.taxAmount) === undefined) {
      errors[id] = 'invoiceLine'
    }
  }
  return errors
}
export const setInvoiceField = (session: FinanceSession, screen: string, id: string,
  value: string): FinanceSession | undefined => {
  if (!invoiceEditorScreens.includes(screen)) return undefined
  const committed = session.records.business.invoices[invoiceEditorId(session)]
  if (!committed || committed.deleted || committed.status !== 'draft') return session
  let draft = selectInvoiceEditor(session).draft
  const documentEdit = editInvoiceTaxDocument(session, draft, id, value)
  if (documentEdit) draft = documentEdit
  else if (headerFields[id]) draft = { ...draft, [headerFields[id]]: value }
  else if (lines[id]) {
    const [lineId, key] = lines[id]!
    draft = { ...draft, lines: draft.lines.map(item => item.id !== lineId ? item : {
      ...item, [key]: value, ...(['price', 'quantity', 'tax'].includes(key)
        && screen !== 'invoice_design_edit' ? { taxAmount: undefined } : {}),
      ...(screen === 'invoice_design_edit' ? { quantity: '1' } : {}),
    }) }
  } else return undefined
  return updateBusiness(updateInvoiceEditor(session, { draft }), { error: undefined })
}

const clearEditorFields = (session: FinanceSession): FinanceSession => ({ ...session,
  fields: Object.fromEntries(Object.entries(session.fields).filter(([key]) =>
    !invoiceEditorScreens.some(screen => key.startsWith(`${screen}:`)))),
})
const captureFields = (session: FinanceSession, screen: string): FinanceSession => {
  for (const [key, value] of Object.entries(session.fields)) {
    if (key.startsWith(`${screen}:`)) session = setInvoiceField(session, screen, key.slice(screen.length + 1), value) ?? session
  }
  return session
}
export const invoiceVariant = (record: Invoice): string => record.lines.length > 1 ? 'standard'
  : record.lines[0]?.id === 'handbook' ? 'remaining' : 'design'
export const invoiceHome = (session: FinanceSession, id = invoiceEditorId(session)): string => {
  const record = findInvoice(session, id)
  if (!record) return 'invoices'
  if (record.deleted) return 'invoices'
  if (record.status === 'cancelled') return 'invoice_015_cancelled'
  const paid = Object.values(session.records.business.allocations)
    .filter(item => item.recordId === record.id && item.linked && item.kind === 'payment')
    .reduce((sum, item) => sum + item.amount, 0)
  const status = record.status === 'draft' ? 'draft' : paid >= invoiceTotals(record).total ? 'paid' : 'issued'
  const variant = invoiceVariant(record)
  return variant === 'standard' ? `invoice_${status === 'paid' ? '015_paid' : status}`
    : `invoice_${variant === 'remaining' ? 'remainder' : 'design'}_${status}`
}

export const reduceInvoiceEditor = (command: FinanceCommand, transition: FinanceTransition): FinanceTransition => {
  let { session, destination } = transition
  const { screen, nodeId } = command
  const b = session.records.business
  if (invoiceEditorScreens.includes(screen)) session = captureFields(session, screen)
  if (destination === 'invoice_new' && ['invoices', 'invoices_empty', 'invoices_page_2', 'clients_customer'].includes(screen)) {
    const id: InvoiceId = ('inv-local-' + session.epoch + '-' + b.invoiceSequence) as InvoiceId
    let number = Number(b.settings.input_2479)
    let reference = ''
    do {
      if (!Number.isSafeInteger(number) || number < 1) return {
        session: updateBusiness(session, { error: 'invoiceHeader' }), destination: screen }
      reference = b.settings.input_2478 + String(number++).padStart(b.settings.input_2479!.length, '0')
    } while (documentReferenceClash(session, reference))
    const draft: Invoice = { id, customerId: 'oak', reference, issued: '2026-11-04', due: '2026-11-18',
      currency: 'GBP', issuer: { ...b.settings }, status: 'draft', deleted: false,
      cancellationReason: '', notes: '', history: [],
      lines: [{ id: 'design', description: 'Design services', quantity: '1', price: '450.00', tax: '20% VAT' },
        { id: 'handbook', description: 'Printed handbook', quantity: '1', price: '60.00', tax: 'Zero rated' }] }
    session = updateBusiness(clearEditorFields(session), { selectedInvoiceId: id,
      invoiceSequence: b.invoiceSequence + 1,
      invoices: { ...b.invoices, [id]: structuredClone(draft) },
      invoiceEditors: { ...b.invoiceEditors, [id]: { draft, removedLines: [] } }, error: undefined })
  }
  const id = invoiceEditorId(session)
  const editor = selectInvoiceEditor(session)
  if (nodeId === 'finance-discard-invoice') session = updateBusiness(updateInvoiceEditor(clearEditorFields(session), {
    draft: structuredClone(b.invoices[id]), removedLines: [], preview: undefined, previewOrigin: undefined,
  }), { error: undefined })
  if (nodeId === 'button_2081' || nodeId === 'button_2088') {
    const removedId = nodeId === 'button_2081' ? 'design' : 'handbook'
    const draft = selectInvoiceEditor(session).draft
    const removed = draft.lines.filter(item => item.id === removedId)
    if (draft.lines.length <= 1) return { session: updateBusiness(session, { error: 'invoiceLine' }), destination: screen }
    session = updateInvoiceEditor(session, {
      draft: { ...draft, lines: draft.lines.filter(item => item.id !== removedId) },
      removedLines: [...editor.removedLines.filter(item => item.id !== removedId), ...removed] })
  }
  if (nodeId === 'button_3422' || nodeId === 'button_3459') {
    const draft = selectInvoiceEditor(session).draft
    session = updateInvoiceEditor(session, { draft: { ...draft, lines: [...draft.lines,
      ...editor.removedLines.filter(item => !draft.lines.some(value => value.id === item.id))]
      .sort((left, right) => left.id.localeCompare(right.id)) }, removedLines: [] })
  }
  const save = ['button_942', 'button_2091', 'button_3427', 'button_3464', 'button_3421', 'button_3472'].includes(nodeId ?? '')
  const issue = ['button_969', 'button_3434'].includes(nodeId ?? '')
  if (save || issue) {
    const current = session.records.business
    const committed = findInvoice(session, id)
    if (!committed) return { session, destination: 'invoices' }
    const source = issue ? committed : selectInvoiceEditor(session).draft
    if (issue && (source.status !== 'draft' || source.deleted) || save && committed.status !== 'draft'
      && !committed.deleted) return { session, destination: invoiceHome(session) }
    const error = validateInvoice(source) ?? (invoiceReferenceClash(session, source) ? 'invoiceReferenceClash' : undefined)
    if (error) return { session: updateBusiness(session, { error }), destination: issue ? 'invoice_new' : screen }
    const record = { ...structuredClone(source), reference: source.reference.trim(), deleted: false,
      status: issue ? 'issued' as const : 'draft' as const,
      issuer: { ...current.settings, ...source.document && source.document.regime !== 'unreviewed' ? {
        input_2473: source.document.sellerName, input_2474: source.document.sellerAddress,
        input_2475: source.document.sellerTaxId,
      } : {} },
      history: issue ? [...source.history, 'Invoice issued'] : source.history }
    session = updateBusiness(updateInvoiceEditor(clearEditorFields(session), {
      draft: structuredClone(record), preview: undefined, previewOrigin: undefined }),
    { invoices: { ...current.invoices, [id]: record }, error: undefined })
    if (issue && source.reference === `${current.settings.input_2478}${current.settings.input_2479}`) {
      session = updateBusiness(session, { settings: { ...current.settings,
        input_2479: String(Number(current.settings.input_2479) + 1).padStart(current.settings.input_2479!.length, '0') } })
    }
    destination = invoiceHome(session)
  }
  if (['finance-delete-draft-confirm', 'finance-restore-draft'].includes(nodeId ?? '') && b.invoices[id]?.status === 'draft') {
    const deleted = nodeId === 'finance-delete-draft-confirm'
    const record = { ...b.invoices[id], deleted }
    session = updateBusiness(updateInvoiceEditor(clearEditorFields(session), {
      draft: structuredClone(record), preview: undefined, previewOrigin: undefined, removedLines: [],
    }), { invoices: { ...b.invoices, [id]: record }, error: undefined })
    destination = deleted ? 'invoices' : invoiceHome(session)
  }
  if (nodeId === 'button_2482') {
    const settings = Object.fromEntries(Object.entries(b.settings).map(([id, value]) =>
      [id, session.fields[`invoice_settings:${id}`] ?? value]))
    if (!settings.input_2473?.trim() || !settings.input_2478?.trim() || !/^\d+$/.test(settings.input_2479 ?? '')
      || !Number.isSafeInteger(Number(settings.input_2479)) || Number(settings.input_2479) < 1) {
      return { session: updateBusiness(session, { error: 'invoiceHeader' }), destination: screen }
    }
    session = updateBusiness(session, { settings, error: undefined })
  }
  if (destination === 'invoice_settings' && screen !== 'invoice_settings'
    || screen === 'invoice_settings' && destination !== 'invoice_settings') {
    session = { ...session, fields: Object.fromEntries(Object.entries(session.fields)
      .filter(([key]) => !key.startsWith('invoice_settings:'))) }
  }
  return { session, destination }
}
