import { orderedAfterConsent } from './ticket-work-merge-consent.js'
import type { Prisma } from '@prisma/client'
import { invalidateReview, withdrawApproval, wakeOnMerge, type DeliveryReceipt } from './ticket-work-delivery.js'
import type { readTicketPullRequest } from './ticket-work-github-read.js'

type Readback = NonNullable<Awaited<ReturnType<typeof readTicketPullRequest>>>

/** Older provider responses may arrive after a newer grant or force-push observation. */
export const reserveDeliveryRead = async (tx: Prisma.TransactionClient, workId: string) => {
  const [row] = await tx.$queryRaw<{ serial: number }[]>`UPDATE agent_ticket_work SET delivery_receipt =
    coalesce(delivery_receipt, '{}'::jsonb) || jsonb_build_object('readSerial',
      coalesce((delivery_receipt->>'readSerial')::int,0) + 1)
    WHERE id = ${workId}::uuid AND status = 'active' RETURNING (delivery_receipt->>'readSerial')::int AS serial`
  return row?.serial
}

export const invalidateDeliveryRead = (receipt: DeliveryReceipt, serial: number) => {
  if ((receipt.readSerial ?? 0) !== serial || (receipt.appliedSerial ?? 0) > serial) return false
  invalidateReview(receipt)
  delete receipt.generation
  receipt.appliedSerial = serial
  return true
}

export const reconcileDeliveryRead = (receipt: DeliveryReceipt, read: Readback, serial: number) => {
  const { target, merge, checks } = read
  if ((receipt.readSerial ?? 0) !== serial || (receipt.appliedSerial ?? 0) > serial) return false
  if (receipt.repository && (receipt.repository.repositoryId !== target.repositoryId
    || receipt.repository.pullNumber !== target.pullNumber)) return false
  if (receipt.merge && (!merge || receipt.merge.mergeCommit !== merge.mergeCommit
    || receipt.merge.head !== target.head)) {
    return false
  }
  const generation = JSON.stringify([target.sourceId, target.connectionId, target.epochId, target.repositoryId,
    target.pullNumber, target.target, target.head, checks?.generation ?? null])
  const approval = receipt.approval
  if (approval && receipt.consent && receipt.consent.id === approval.consentId && !receipt.hold
    && !receipt.consent.withdrawnAt && generation === receipt.generation && approval.head === target.head
    && approval.epochId === target.epochId && checks?.proof && checks.proof === approval.checks) {
    if (!merge && approval.authorizedReadSerial !== undefined && serial > approval.authorizedReadSerial) {
      receipt.consent.openAfterConsentAt ??= new Date().toISOString()
    }
    if (merge && orderedAfterConsent(approval.at, merge.mergedAt, Boolean(receipt.consent.openAfterConsentAt))) {
      receipt.consent.mergeCommit ??= merge.mergeCommit
    }
  }
  const firstT3Read = !receipt.generation && receipt.t3Review?.head === target.head
    && receipt.t3Review.repositoryId === String(target.repositoryId) && receipt.t3Review.number === target.pullNumber
  if (!firstT3Read && generation !== receipt.generation) invalidateReview(receipt)
  if (!checks?.proof || (receipt.approval && receipt.approval.checks !== checks.proof)) withdrawApproval(receipt)
  receipt.generation = generation
  receipt.repository = { repositoryId: target.repositoryId, pullNumber: target.pullNumber, sourceId: target.sourceId,
    connectionId: target.connectionId, epochId: target.epochId }
  receipt.appliedSerial = serial
  return true
}

/** The tool and source poller commit the same observation and create one wake under the work lock. */
export async function applyDeliveryRead(tx: Prisma.TransactionClient, work: { id: string; threadId: string },
  agentId: string, runId: string | null, receipt: DeliveryReceipt, read: Readback | undefined, serial: number) {
  if (!read || !reconcileDeliveryRead(receipt, read, serial)) {
    if (invalidateDeliveryRead(receipt, serial)) await tx.agentTicketWork.update({
      where: { id: work.id }, data: { deliveryReceipt: receipt } })
    return false
  }
  if (read.merge) {
    if (!receipt.merge) await wakeOnMerge(tx, work, agentId, runId)
    receipt.merge = read.merge
  }
  await tx.agentTicketWork.update({ where: { id: work.id }, data: { deliveryReceipt: receipt,
    lastPrState: read.merge ? 'MERGED' : 'OPEN', prSeenAt: new Date() } })
  return true
}
