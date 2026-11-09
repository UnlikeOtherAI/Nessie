import type { FinanceCommand, FinanceTransition } from './finance-records'
import { receiptForScreen } from './receipt-editor'
import { updateReceiptDomain } from './receipt-model'

/** Local authored delivery outcomes only. This reducer never calls Xero or a financial service. */
export const reduceReceiptDelivery = (command: FinanceCommand, transition: FinanceTransition): FinanceTransition => {
  let { session, destination } = transition
  const { nodeId = '', screen } = command
  const receipt = receiptForScreen(screen, session)
  if (['button_353', 'button_535', 'button_534'].includes(nodeId)) session = updateReceiptDomain(session, {
    movementTask: { receiptId: receipt.id, mode: nodeId === 'button_534' ? 'choose' : 'create',
      evidenceReceiptId: receipt.id,
      returnRoute: receipt.movementId ? 'receipt_ready_linked' : 'receipt_ready_unlinked' },
  })
  if (['agent_xero', 'receipt_xero_sent', 'xero_delivery_uncertain', 'xero_delivery_failed'].includes(screen)
    && ['receipt_ready_linked', 'receipt_ready_unlinked'].includes(destination ?? '')) {
    destination = receipt.movementId ? 'receipt_ready_linked' : 'receipt_ready_unlinked'
  }
  return { session, destination }
}
