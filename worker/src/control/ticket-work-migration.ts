import type { PrismaClient } from '@prisma/client'
import { canMemberEditProjectBoards, ticketInWorkFlow } from '@nessie/team-admin'
import { closeTicketWorkSessionsInTransaction, endTicketWork, recordTicketWorkActivity } from '@nessie/executor-manage'

import { lockRetainedTicketTrigger, lockTicketWake } from './ticket-wake-lock.js'
import { goalAllowsTicketWake, queueTicketWorkRun } from './ticket-work-run.js'

/** Drain records left in the retired machine queue once. Their sessions keep
 * their ownership; the next run discovers Computers' current assignments.
 */
export const resumeLegacyTicketQueue = async (prisma: PrismaClient, workId: string): Promise<void> => {
  const ref = await prisma.agentTicketWork.findUnique({ where: { id: workId },
    select: { taskId: true, triggerId: true } })
  if (!ref) return
  await prisma.$transaction(async (tx) => {
    const live = ref.triggerId && await lockRetainedTicketTrigger(tx, ref.triggerId)
    await lockTicketWake(tx, workId, ref.taskId)
    const work = await tx.agentTicketWork.findFirst({
      where: { id: workId, triggerId: live ? ref.triggerId : null, status: { in: ['queued', 'waiting_machine'] } },
      include: { trigger: true },
    })
    const trigger = live ? work?.trigger : null
    if (!work) return
    const authorCanEdit = work.startedByUserId && await canMemberEditProjectBoards(tx, {
      organizationId: work.organizationId, projectId: work.projectId, userId: work.startedByUserId,
    })
    if (!authorCanEdit) {
      await closeTicketWorkSessionsInTransaction(tx, [work], 'mover_lost_access', null)
      // Draining the retired queue is a migration: quiet.
      await endTicketWork(tx, { work, status: 'cancelled', reason: 'mover_lost_access', by: 'system', news: 'quiet' })
      return
    }
    const inFlow = trigger?.scopeBoardId && await ticketInWorkFlow(tx, {
      boardId: trigger.scopeBoardId, config: trigger.config, taskId: work.taskId,
    })
    if (!trigger?.agentId || !trigger.enabled || !inFlow) {
      await closeTicketWorkSessionsInTransaction(tx, [work], 'ticket_left_flow', null)
      await endTicketWork(tx, { work, status: 'cancelled', reason: 'left_flow', by: 'system', news: 'quiet' })
      return
    }
    if (trigger.status !== 'active' || !goalAllowsTicketWake(workId, 'active', work.goalMetadata)) return
    await tx.agentTicketWork.update({
      where: { id: work.id },
      data: { status: 'active', stateReason: null, queuePosition: null, executorId: null, clockStartedAt: new Date() },
    })
    const delivery = await tx.agentTriggerDelivery.create({
      data: {
        triggerId: trigger.id, dedupeKey: `project-manager-migration:${work.id}`, source: 'dequeue',
        deliveredAt: new Date(), status: 'delivered',
        payload: { eventType: 'dequeued', originKind: 'system', outcome: 'follow',
          taskId: work.taskId, wakeReason: 'dequeued', workId: work.id },
      }, select: { id: true },
    })
    await recordTicketWorkActivity(tx, { work, eventType: 'work_resumed', status: 'active', reason: null })
    await queueTicketWorkRun(tx, {
      work, trigger: { ...trigger, agentId: trigger.agentId, organizationId: work.organizationId },
      deliveryId: delivery.id,
      event: { at: new Date().toISOString(), reason: 'dequeued', summary: 'continued with Computers access',
        text: 'The ticket-specific machine queue has been retired. Continue from this ticket and your workflow. '
          + 'Use an available computer already granted to you, or choose when to check back.' },
    })
  })
}
