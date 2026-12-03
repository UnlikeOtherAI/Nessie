import { Prisma, type TaskStatus } from '@prisma/client'
import type { TaskEventOrigin } from '@nessie/schemas'

const VALID_TRANSITIONS: Record<TaskStatus, TaskStatus[]> = {
  inbox: ['assigned', 'in_progress', 'review', 'done', 'cancelled'],
  assigned: ['in_progress', 'review', 'done', 'inbox', 'cancelled'],
  in_progress: ['inbox', 'review', 'awaiting_approval', 'done', 'failed', 'cancelled'],
  review: ['inbox', 'in_progress', 'done', 'failed', 'cancelled'],
  awaiting_approval: ['inbox', 'in_progress', 'done', 'failed', 'cancelled'],
  done: ['inbox', 'in_progress', 'review'],
  failed: ['in_progress', 'cancelled'],
  cancelled: ['inbox'],
}

export const isProjectTaskTransitionValid = (from: TaskStatus, to: TaskStatus): boolean =>
  from !== to && (VALID_TRANSITIONS[from]?.includes(to) ?? false)

export const isArchivedProjectTaskStatus = (status: TaskStatus): boolean =>
  status === 'failed' || status === 'cancelled'

/** Native coding work uses its verified delivery decision for the agent's Done move. */
export const requiresTicketDelivery = async (tx: Prisma.TransactionClient, taskId: string,
  origin: TaskEventOrigin | undefined): Promise<boolean> =>
  origin?.kind === 'agent' && await tx.run.count({ where: { id: origin.runId, agentId: origin.agentId,
    ticketWork: { taskId, OR: [{ pullRequestUrl: { startsWith: 'https://github.com/' } },
      { deliveryReceipt: { not: Prisma.DbNull } }] } } }) > 0
