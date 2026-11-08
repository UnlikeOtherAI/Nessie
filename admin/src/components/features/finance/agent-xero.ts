import type { FinanceCommand, FinanceSession, FinanceTransition } from './finance-records'
import { receiptForScreen } from './receipt-editor'
import { getReceipt, putReceipt, type ReceiptDelivery } from './receipt-model'
import { withAgent, type XeroReview } from './agent-model'
import { freezeReport } from './report-model'

export const beginXeroReview = (session: FinanceSession, origin: string): FinanceSession => {
  const old = session.records.agents.xeroReview
  if (['xero_delivery_failed', 'xero_delivery_uncertain', 'xero_draft_reconnect', 'connection_xero'].includes(origin) && old) return session
  const receipt = receiptForScreen(origin, session), source = receipt.sources.find(item => item.id === receipt.sourceId)
  const review: XeroReview = { receiptId: receipt.id, revision: receipt.revision, values: { ...receipt.values },
    sourceId: source?.id, filename: source?.filename, connectionId: 'northstar-xero', actor: session.records.agents.actor,
    priorRequestId: receipt.delivery?.id }
  return withAgent(session, { xeroReview: freezeReport(review), error: undefined })
}
export const reduceXeroReview = (command: FinanceCommand, transition: FinanceTransition): FinanceTransition => {
  let { session, destination } = transition
  const { screen, nodeId = '' } = command
  if (!['button_2517', 'button_3165', 'button_10452', 'button_10453', 'button_3184', 'agent-xero-review-again'].includes(nodeId)) {
    return transition
  }
  if (nodeId === 'agent-xero-review-again') return { session: beginXeroReview(session, 'agent_xero'), destination: 'agent_xero' }
  if (!session.records.agents.xeroReview) session = beginXeroReview(session, screen)
  const review = session.records.agents.xeroReview!, receipt = getReceipt(session, review.receiptId)
  if (!receipt || review.actor !== session.records.agents.actor || receipt.status !== 'Ready'
    || receipt.revision !== review.revision
    || receipt.sourceId !== review.sourceId || JSON.stringify(receipt.values) !== JSON.stringify(review.values)) {
    return { session: withAgent(session, { error: { screen: 'agent_xero', key: 'sourceChanged' } }), destination: 'agent_xero' }
  }
  const prior = receipt.delivery
  if (nodeId === 'button_3184') return { session: prior ? putReceipt(session, { ...receipt,
    delivery: freezeReport({ ...prior, connectionReviewed: true }) }) : session, destination: 'agent_xero' }
  if (prior?.status === 'failed' && !prior.connectionReviewed && nodeId === 'button_2517') {
    return { session, destination: 'xero_draft_reconnect' }
  }
  if (prior?.status === 'created' && prior.sourceRevision === review.revision) return { session, destination: 'receipt_xero_sent' }
  if (prior && prior.sourceRevision !== review.revision && review.priorRequestId !== prior.id) return {
    session: withAgent(session,
    { error: { screen: 'agent_xero', key: 'sourceChanged' } }), destination: 'agent_xero' }
  const status: ReceiptDelivery['status'] = nodeId === 'button_10452' ? 'uncertain'
    : nodeId === 'button_10453' ? 'failed' : 'created'
  const delivery = freezeReport({ id: prior?.sourceRevision === review.revision ? prior.id
    : `receipt-delivery-${receipt.id}-${receipt.revision}`,
    sourceRevision: review.revision, values: structuredClone(review.values), status,
    sourceId: review.sourceId, filename: review.filename, connectionId: review.connectionId,
    actor: review.actor, localOnly: true as const,
    ...prior?.connectionReviewed ? { connectionReviewed: true as const } : {} })
  session = putReceipt(session, { ...receipt, delivery, deliveryHistory: prior && prior.id !== delivery.id
    ? [...receipt.deliveryHistory ?? [], prior] : receipt.deliveryHistory })
  session = withAgent(session, { error: undefined })
  destination = status === 'created' ? 'receipt_xero_sent' : status === 'uncertain' ? 'xero_delivery_uncertain' : 'xero_delivery_failed'
  return { session, destination }
}
