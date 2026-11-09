import type { FinanceCommand, FinanceTransition } from './finance-records'
import { getReceipt, putReceipt, updateReceiptDomain } from './receipt-model'
import { receiptForScreen } from './receipt-editor'

/** Finite authored captures retain page identities; this does not claim camera/OCR execution. */
export const reduceReceiptCapture = (command: FinanceCommand, transition: FinanceTransition): FinanceTransition => {
  let { session, destination } = transition
  const { nodeId = '' } = command
  if (nodeId === 'button_10917') destination = 'problems'
  const selections: Record<string, string[]> = { button_249: ['front'], button_254: ['front', 'items'],
    button_3023: ['front'], button_3024: ['items', 'front'], button_3032: ['front', 'items'],
    button_3029: ['front', 'items'], button_3027: ['front', 'items-retaken'] }
  if (selections[nodeId]) session = updateReceiptDomain(session, { captureDraft: selections[nodeId] })
  const accept: Record<string, string[]> = { button_255: ['front'], button_3025: ['front', 'items'],
    button_3030: ['front'], button_3033: ['items', 'front'] }
  if (accept[nodeId]) {
    const receipt = getReceipt(session, 'office')!
    if (receipt.status === 'Deleted') return { session, destination: 'receipt_deleted' }
    const pages = session.records.receipts.captureDraft ?? accept[nodeId]!
    const id = `office-capture-${pages.join('-')}`
    const source = { id, filename: 'OfficeLab scan', pages, available: true, origin: 'capture' as const }
    if (receipt.sourceId === id) return { session: updateReceiptDomain(session,
      { selectedId: 'office', captureDraft: undefined }), destination: receipt.status === 'Ready'
      ? receipt.movementId ? 'receipt_ready_linked' : 'receipt_ready_unlinked'
      : receipt.status === 'Processing' ? 'receipt_processing' : 'receipt_review' }
    session = putReceipt(session, { ...receipt, status: 'Processing', sourceId: id,
      sources: [...receipt.sources.filter(item => item.id !== id), source], revision: receipt.revision + 1 })
    session = updateReceiptDomain(session, { selectedId: 'office', captureDraft: undefined })
    destination = 'receipt_processing'
  }
  if (['receipt-processing-check', 'button_3580', 'button_3591'].includes(nodeId)) {
    const receipt = receiptForScreen(command.screen, session)
    session = putReceipt(session, { ...receipt, status: receipt.status === 'Processing' ? 'Needs review' : receipt.status })
    destination = 'receipt_review'
  }
  if (nodeId === 'button_410' || nodeId === 'button_2974' || nodeId === 'button_3006') {
    const id = nodeId === 'button_3006' ? 'locked' : 'damaged', receipt = getReceipt(session, id)!
    session = putReceipt(session, { ...receipt, status: nodeId === 'button_410' ? 'Processing'
      : receipt.status === 'Ready' ? 'Ready' : 'Needs review' })
  }
  return { session, destination }
}
