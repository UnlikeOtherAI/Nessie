import type { Prisma } from '@prisma/client'
import { invalidateReview, type DeliveryReceipt } from './ticket-work-delivery.js'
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
  if (generation !== receipt.generation) invalidateReview(receipt)
  if (!checks?.proof || (receipt.approval && receipt.approval.checks !== checks.proof)) delete receipt.approval
  receipt.generation = generation
  receipt.repository = { repositoryId: target.repositoryId, pullNumber: target.pullNumber, sourceId: target.sourceId,
    connectionId: target.connectionId, epochId: target.epochId }
  receipt.appliedSerial = serial
  return true
}
