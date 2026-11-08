import { appendFinanceContent, mapFinanceScreen, type FinanceSession } from './finance-records'
import { invoiceForScreen } from './invoice-identity'
import { invoiceEditorScreens } from './invoice-editor'
import { selectInvoiceEditor } from './business-model'
import { invoiceTaxDocument } from './invoice-tax-document'
import { receiptForScreen, receiptDraftValues, receiptFields } from './receipt-editor'
import { receiptTaxDocument } from './receipt-tax-document'
import { type TaxDocumentReview, type TaxDocumentField } from './tax-document'
import type { MockNode, MockScreen } from './mock-types'

const section = (id: string, key: string, children: MockNode[]): MockNode => ({ id, component: 'section',
  children: [{ id: `${id}-title`, component: 'heading', props: { level: 2, textKey: `taxDocuments.${key}` } }, ...children] })
const row = (id: string, children: MockNode[]): MockNode => ({ id, component: 'row', children })
const input = (doc: TaxDocumentReview, key: TaxDocumentField, errors: Record<string, string>,
  type?: string): MockNode => ({ id: `tax-document-${key}`, component: 'input',
  props: { labelKey: `taxDocuments.${key}`, value: doc[key], inputType: type, errorKey: errors[`tax-document-${key}`] } })
const select = (doc: TaxDocumentReview, key: TaxDocumentField, options: string[],
  errors: Record<string, string>): MockNode => ({ id: `tax-document-${key}`, component: 'select', props: {
  labelKey: `taxDocuments.${key}`, value: doc[key], options,
  optionKeys: Object.fromEntries(options.map(value => [value, `taxDocuments.option_${value || 'unspecified'}`])),
  errorKey: errors[`tax-document-${key}`],
} })

const editor = (doc: TaxDocumentReview, errors: Record<string, string>, credit: boolean,
  originals: { value: string; label: string }[]): MockNode => {
  const fields: MockNode[] = [select(doc, 'regime', ['unreviewed', 'standard', 'simplified', 'other'], errors)]
  if (doc.regime !== 'unreviewed') {
    fields.push(select(doc, 'jurisdiction', ['unspecified', 'GB', 'CZ', 'other'], errors),
      row('tax-seller-name-id', [input(doc, 'sellerName', errors), input(doc, 'sellerTaxId', errors)]),
      input(doc, 'sellerAddress', errors),
      row('tax-buyer-name-id', [input(doc, 'buyerName', errors), input(doc, 'buyerTaxId', errors)]),
      input(doc, 'buyerAddress', errors),
      row('tax-supply-point', [input(doc, 'supplyDate', errors, 'date'), input(doc, 'taxPoint', errors, 'date')]),
      row('tax-received-period', [input(doc, 'receivedDate', errors, 'date'), input(doc, 'taxPeriod', errors, 'month')]))
    if (credit) fields.push({ id: 'tax-document-originalReceiptId', component: 'select', props: {
      labelKey: 'taxDocuments.originalReceiptId', value: doc.originalReceiptId,
      options: [{ value: '', label: '' }, ...originals], errorKey: errors['tax-document-originalReceiptId'],
    } }, input(doc, 'originalReference', errors))
    fields.push({ id: 'tax-document-domesticTaxReviewed', component: 'checkbox', props: {
      labelKey: 'taxDocuments.domesticTaxReviewed', checked: doc.domesticTaxReviewed === 'true',
      value: doc.domesticTaxReviewed, errorKey: errors['tax-document-domesticTaxReviewed'],
    } })
    if (doc.domesticTaxReviewed === 'true') fields.push(
      row('tax-domestic-amount', [select(doc, 'domesticCurrency', ['', 'GBP', 'CZK', 'EUR', 'USD', 'JPY', 'KWD'], errors),
        input(doc, 'domesticTax', errors)]),
      row('tax-conversion-date-rate', [input(doc, 'conversionDate', errors, 'date'), input(doc, 'conversionRate', errors)]),
      input(doc, 'conversionSource', errors), input(doc, 'conversionReason', errors))
  }
  return section('tax-document-review', 'title', fields)
}

export const taxDocumentFacts = (id: string, doc: TaxDocumentReview,
  issueDate?: string): MockNode => section(id, 'title', [{
  id: `${id}-facts`, component: 'table', presentation: { kind: 'facts', label: 'label', value: 'value' }, props: {
    columns: [{ key: 'label', label: '' }, { key: 'value', label: '' }],
    rows: [
      ...issueDate ? [{ labelKey: 'taxDocuments.issueDate', value: issueDate }] : [],
      { labelKey: 'taxDocuments.regime', valueKey: `taxDocuments.option_${doc.regime}` },
      { labelKey: 'taxDocuments.jurisdiction', valueKey: `taxDocuments.option_${doc.jurisdiction}` },
      { labelKey: 'taxDocuments.domesticTaxReviewed', valueKey: doc.domesticTaxReviewed === 'true'
        ? 'taxDocuments.option_reviewed' : 'taxDocuments.option_unreviewed' },
      ...Object.entries(doc).filter(([key, value]) => typeof value === 'string' && value
        && !['regime', 'jurisdiction', 'domesticTaxReviewed', 'originalReceiptId', 'originalRevision'].includes(key)
        && (doc.domesticTaxReviewed === 'true' || !key.startsWith('domestic') && !key.startsWith('conversion')))
        .map(([key, value]) => ({ labelKey: `taxDocuments.${key}`, value })),
      ...doc.originalDocument ? [{ labelKey: 'taxDocuments.originalTotal',
        value: `${doc.originalDocument.total} ${doc.originalDocument.currency.slice(0, 3)}` }] : [],
    ],
  },
}])

/** Reuse the existing owning forms and detail pages, retaining their Save/Discard and revision contracts. */
export const projectTaxDocuments = (source: MockScreen, screen: string, session: FinanceSession): MockScreen => {
  const invoiceId = invoiceForScreen(screen, session)
  const invoice = invoiceId && session.records.business.invoices[invoiceId]
  const invoiceReadback = invoice && screen === 'invoice_preview'
    ? selectInvoiceEditor(session, invoice.id).preview ?? selectInvoiceEditor(session, invoice.id).draft : invoice
  const invoiceEditor = invoiceEditorScreens.includes(screen)
  const receiptEditor = Boolean(receiptFields[screen]) && ['receipt_review', 'receipt_manual', 'receipt_edit_ready',
    'linked_receipt_edit', 'internet_review', 'damaged_manual', 'locked_manual', 'locked_review'].includes(screen)
  let block: MockNode | undefined
  if (invoiceEditor && invoice) block = editor(invoiceTaxDocument(session), {}, false, [])
  if (receiptEditor) {
    const receipt = receiptForScreen(screen, session), values = receiptDraftValues(screen, session)
    block = editor(receiptTaxDocument(session, screen),
      session.records.receipts.drafts[receipt.id]?.documentErrors ?? {},
      values.type === 'Credit note', Object.values(session.records.receipts.byId)
        .filter(item => item.id !== receipt.id && !['Deleted', 'Duplicate'].includes(item.status))
        .map(item => ({ value: item.id, label: `${item.values.reference || item.id} · ${item.values.supplier}` })))
  }
  if (block) {
    let placed = false
    const receiptDate = receiptEditor && receiptTaxDocument(session, screen).regime !== 'unreviewed'
      ? Object.entries(receiptFields[screen] ?? {}).find(([, key]) => key === 'date')?.[0] : undefined
    const result = mapFinanceScreen(source, node => {
      if (node.id === receiptDate) return { ...node, props: { ...node.props, labelKey: 'taxDocuments.issueDate' } }
      if (placed || !(node.id === 'invoice-editor-actions' || node.component === 'row'
        && node.children?.some(child => ['button_301', 'button_302', 'button_387', 'button_320',
          'button_2381', 'button_2984', 'button_3015', 'button_3070'].includes(child.id)))) return node
      placed = true
      return { id: 'tax-document-before-actions', component: 'section', children: [block!, node] }
    })
    return placed ? result : appendFinanceContent(result, [block])
  }
  const invoiceDetail = invoice && !screen.startsWith('payment_') && !screen.startsWith('paid_')
    && !screen.startsWith('customer_refund') && !screen.startsWith('agent_')
    && !['invoice_credit', 'invoice_credit_review', 'invoice_cancel', 'invoice_015_cancel'].includes(screen)
  if (invoiceDetail && invoiceReadback?.document) return appendFinanceContent(source,
    [taxDocumentFacts('tax-document-saved', invoiceReadback.document)])
  const receipt = receiptForScreen(screen, session)
  if (['receipt_ready_linked', 'receipt_ready_unlinked', 'receipt_ready', 'receipt_saved', 'receipt_history',
    'receipt_fx_ready', 'office_email_ready', 'internet_ready', 'damaged_ready', 'locked_ready',
    'locked_manual_ready'].includes(screen) && receipt.document) return appendFinanceContent(source,
    [taxDocumentFacts('tax-document-saved', receipt.document, receipt.values.date)])
  return source
}
