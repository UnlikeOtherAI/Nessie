import type { FinanceSession } from './finance-records'
import { financeMockPath } from './mock-routes'

const scoped = new Set(['receipt_review', 'receipt_edit_ready', 'linked_receipt_edit', 'receipt_saved', 'receipt_history',
  'receipt_ready_linked', 'receipt_ready_unlinked', 'receipt_source', 'receipt_source_2', 'receipt_delete', 'receipt_deleted',
  'linked_receipt_source', 'linked_receipt_source_2', 'receipt_lines', 'receipt_line_new', 'receipt_conflict',
  'receipt_invalid', 'receipt_match', 'receipt_match_confirm', 'receipt_processing', 'scan_single_review',
  'scan_reordered_review', 'scan_single_source', 'scan_reordered_source', 'agent_xero', 'receipt_xero_sent',
  'xero_delivery_uncertain', 'xero_delivery_failed', 'transaction_new'])
for (const route of ['receipt_source_download', 'receipt_source_2_download', 'linked_receipt_source_download',
  'linked_receipt_source_2_download', 'processing_delayed']) scoped.add(route)
for (const route of ['supplier_picker', 'supplier_new', 'supplier_defaults']) scoped.add(route)

/** The navigation ledger retains the document identity with the address, including Back/reopened editors. */
export const withReceiptRoute = (session: FinanceSession, receiptId?: string): FinanceSession => !receiptId
  ? session : { ...session, records: { ...session.records,
    receipts: { ...session.records.receipts, selectedId: receiptId } } }
export const receiptNavigationPath = (route: string, session: FinanceSession): string => {
  const path = financeMockPath(route)
  return scoped.has(route) ? `${path}?receipt=${encodeURIComponent(session.records.receipts.selectedId)}` : path
}
