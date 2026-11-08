import { appendFinanceContent, mapFinanceScreen, type FinanceSession } from './finance-records'
import { invoiceForScreen } from './invoice-identity'
import { invoiceEditorScreens } from './invoice-editor'
import { selectInvoiceEditor } from './business-model'
import { invoiceTaxDocument } from './invoice-tax-document'
import { receiptForScreen, receiptDraftValues, receiptFields } from './receipt-editor'
import { receiptTaxDocument } from './receipt-tax-document'
import { taxDocumentEditor, taxDocumentFacts } from './tax-document-controls'
import type { MockNode, MockScreen } from './mock-types'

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
  if (invoiceEditor && invoice) block = taxDocumentEditor(invoiceTaxDocument(session), {}, false, [])
  if (receiptEditor) {
    const receipt = receiptForScreen(screen, session), values = receiptDraftValues(screen, session)
    block = taxDocumentEditor(receiptTaxDocument(session, screen),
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
