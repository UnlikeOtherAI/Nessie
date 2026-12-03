import { Prisma, type TaskStatus } from '@prisma/client'
import { TICKET_WORK_LIVE_STATUSES, type TaskEventOrigin } from '@nessie/schemas'
import { lockTicketForWork } from './ticket-work-lock.js'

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

/** All agent entry points honor the active ticket's delivery decision, across conversations. */
export const requiresTicketDelivery = async (tx: Prisma.TransactionClient, taskId: string,
  origin: TaskEventOrigin | undefined): Promise<boolean> => {
  await lockTicketForWork(tx, taskId)
  const work = { taskId, status: { in: [...TICKET_WORK_LIVE_STATUSES] },
    boardResearchAuthorization: { equals: Prisma.DbNull } }
  if (origin?.kind === 'agent') {
    return await tx.agentTicketWork.count({ where: { ...work,
      OR: [{ pullRequestUrl: { startsWith: 'https://github.com/', mode: 'insensitive' } },
        { deliveryReceipt: { not: Prisma.DbNull } }] } }) > 0
  }
  return await tx.agentTicketWork.count({ where: { ...work,
    deliveryReceipt: { path: ['hold'], not: Prisma.AnyNull } } }) > 0
}
