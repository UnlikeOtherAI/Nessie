import type { FinanceCommand, FinanceTransition } from './finance-records'
import { receiptForScreen } from './receipt-editor'
import { putReceipt, updateReceiptDomain, type ReceiptRecord } from './receipt-model'

/** Local authored delivery outcomes only. This reducer never calls Xero or a financial service. */
export const reduceReceiptDelivery = (command: FinanceCommand, transition: FinanceTransition): FinanceTransition => {
  let { session, destination } = transition
  const { nodeId = '', screen } = command
  const receipt = receiptForScreen(screen, session)
  if (['button_2517', 'button_3165', 'button_10452', 'button_10453'].includes(nodeId)) {
    if (receipt.status !== 'Ready') return { session, destination: 'receipt_review' }
    const prior = receipt.delivery
    const status = nodeId === 'button_10452' ? 'uncertain' : nodeId === 'button_10453' ? 'failed' : 'created'
    const delivery: ReceiptRecord['delivery'] = prior?.status === 'created' ? prior : {
      id: prior?.id ?? `receipt-delivery-${receipt.id}-${receipt.revision}`,
      sourceRevision: prior?.sourceRevision ?? receipt.revision,
      values: prior?.values ?? { ...receipt.values }, status }
    session = putReceipt(session, { ...receipt, delivery })
  }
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
