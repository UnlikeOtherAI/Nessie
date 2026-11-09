import type { FinanceSession } from './finance-records'
import { financeMockPath } from './mock-routes'
import { selectLedgerMovement } from './ledger-model'
import { ledgerMovementRoutes } from './ledger-identity'
import { getReceipt, receiptsForMovement } from './receipt-model'

const scoped = new Set(['receipt_review', 'receipt_edit_ready', 'linked_receipt_edit', 'receipt_saved', 'receipt_history',
  'receipt_ready_linked', 'receipt_ready_unlinked', 'receipt_source', 'receipt_source_2', 'receipt_delete', 'receipt_deleted',
  'linked_receipt_source', 'linked_receipt_source_2', 'receipt_lines', 'receipt_line_new', 'receipt_conflict',
  'receipt_invalid', 'receipt_match', 'receipt_match_confirm', 'receipt_processing', 'scan_single_review',
  'scan_reordered_review', 'scan_single_source', 'scan_reordered_source', 'agent_xero', 'receipt_xero_sent',
  'xero_delivery_uncertain', 'xero_delivery_failed', 'transaction_new', 'receipt_duplicate',
  'duplicate_compare', 'duplicate_confirm', 'duplicate_separate', 'duplicate_history'])
for (const route of ['receipt_source_download', 'receipt_source_2_download', 'linked_receipt_source_download',
  'linked_receipt_source_2_download', 'processing_delayed', 'evidence_view', 'evidence_view_edit', 'evidence_view_edit_2',
  'evidence_view_new', 'evidence_view_new_2', 'transaction_evidence', 'transaction_evidence_pick',
  'transaction_evidence_attach']) scoped.add(route)
for (const route of ['supplier_picker', 'supplier_new', 'supplier_defaults']) scoped.add(route)

/** The navigation ledger retains the document identity with the address, including Back/reopened editors. */
export const withReceiptRoute = (session: FinanceSession, receiptId?: string, movementId?: string,
  scheduleId?: string, sourceId?: string, sourcePage?: number): FinanceSession => {
  let scoped = receiptId ? { ...session, records: { ...session.records,
    receipts: { ...session.records.receipts, selectedId: receiptId } } } : session
  if (movementId) scoped = selectLedgerMovement(scoped, movementId,
    scoped.records.ledger.selectedMovementId === movementId ? scoped.records.ledger.taskOrigin : undefined)
  if (movementId && receiptId) scoped = { ...scoped, records: { ...scoped.records,
    receipts: { ...scoped.records.receipts, intake: { ...scoped.records.receipts.intake,
      sourceView: { receiptId, movementId, sourceId: getReceipt(scoped, receiptId)?.sourceId ?? '',
        returnRoute: 'transaction_evidence' },
    } } } }
  if (scheduleId) scoped = { ...scoped, records: { ...scoped.records, settings: { ...scoped.records.settings,
    selectedScheduleId: scheduleId, generatedScheduleId: scheduleId } } }
  if (receiptId && sourceId) {
    const view = scoped.records.receipts.intake.sourceView
    scoped = { ...scoped, records: { ...scoped.records, receipts: { ...scoped.records.receipts,
      intake: { ...scoped.records.receipts.intake, sourceView: { receiptId, sourceId, page: sourcePage ?? 0,
        returnRoute: view?.receiptId === receiptId && view.sourceId === sourceId ? view.returnRoute : 'receipt_review',
        ...movementId ? { movementId } : {} } } } } }
  }
  return scoped
}
const cashRoutes = new Set(['transaction', 'transaction_edit', 'transaction_delete', 'transaction_history',
  'transaction_location', 'office_split', 'locked_transaction', 'expense_correction', 'expense_correction_review',
  'expense_correction_done', 'transaction_evidence', 'transaction_evidence_pick', 'transaction_evidence_attach',
  'evidence_view', 'evidence_view_edit', 'evidence_view_edit_2', ...Object.keys(ledgerMovementRoutes)])
export const receiptNavigationPath = (route: string, session: FinanceSession): string => {
  const [id = '', query] = route.split('?'), path = financeMockPath(id)
  const params = new URLSearchParams(query)
  const movementId = session.records.ledger.selectedMovementId, view = session.records.receipts.intake.sourceView
  const evidenceRoute = ['transaction_evidence', 'transaction_evidence_pick', 'transaction_evidence_attach',
    'evidence_view', 'evidence_view_edit', 'evidence_view_edit_2'].includes(id)
  const linked = receiptsForMovement(session, movementId)
  const receiptId = evidenceRoute ? view?.movementId === movementId ? view.receiptId
    : linked.find(item => item.id === session.records.receipts.selectedId)?.id ?? linked[0]?.id ?? 'missing-evidence'
    : session.records.receipts.selectedId
  if (scoped.has(id) && !params.has('receipt')) params.set('receipt', receiptId)
  if ((id.startsWith('receipt_source') || id.startsWith('linked_receipt_source') || id.startsWith('evidence_view'))
    && view?.receiptId === receiptId) {
    if (!params.has('source')) params.set('source', view.sourceId)
    if (!params.has('sourcePage')) params.set('sourcePage', String((view.page ?? (id.includes('_2') ? 1 : 0)) + 1))
  }
  if (cashRoutes.has(id) && !params.has('movement')) params.set('movement', session.records.ledger.selectedMovementId)
  if (session.records.settings.generatedScheduleId && ['transactions', 'transactions_page_2'].includes(id)) {
    params.set('schedule', session.records.settings.generatedScheduleId)
  }
  return `${path}${params.size ? `?${params}` : ''}`
}
