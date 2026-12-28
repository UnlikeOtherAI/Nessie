import type { Prisma } from '@prisma/client'
import { GoalMetadataSchema, goalView } from '@nessie/schemas'
import type { TicketWriter } from '../run/dev-ticket-writer.js'
import { deliveryReceipt } from '../run/ticket-work-delivery.js'

// Status reads are advisory. Take the Goal lock before admitting a wake.
export const goalAllowsTicketWake = (id: string, status: string, metadata: Prisma.JsonValue) =>
  !metadata || goalView({ kind: 'ticket_work', id }, status, GoalMetadataSchema.parse(metadata)).state === 'active'

// A personal assignment is never taken over. Only the active ticket run can
// reconcile the session the assigned person started for their own ticket.
type TicketScope = Pick<TicketWriter, 'workId' | 'taskId' | 'agentId' | 'organizationId' | 'projectId'>

export async function reconciliationWork(tx: Prisma.TransactionClient, writer: TicketScope) {
  const { taskId, agentId, organizationId, projectId } = writer
  const work = await tx.agentTicketWork.findFirst({ where: {
    id: writer.workId, taskId, agentId, organizationId, projectId, status: 'active', endedAt: null,
    task: { status: { in: ['in_progress', 'review'] } },
    trigger: { is: { status: 'active', enabled: true, retiredAt: null, agentId, type: 'ticket_changed' } },
  }, select: { id: true, status: true, goalMetadata: true, deliveryReceipt: true, triggerId: true,
    awaitingAnswerAt: true, startedByUserId: true,
    task: { select: { assigneeAgentId: true, assigneeUserId: true } } } })
  if (!work || !goalAllowsTicketWake(work.id, work.status, work.goalMetadata)) return
  const { assigneeAgentId, assigneeUserId } = work.task
  if (assigneeUserId ? assigneeUserId !== work.startedByUserId || assigneeAgentId : assigneeAgentId !== agentId) return
  const receipt = deliveryReceipt.parse(work.deliveryReceipt ?? {})
  if (receipt.hold || receipt.deliveryPolicy || receipt.consent || receipt.approval || receipt.merge) return
  return work
}
