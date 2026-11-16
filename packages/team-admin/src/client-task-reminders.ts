import type { Prisma, PrismaClient } from '@prisma/client'
import { QueueRetryAfterError, queueUserAlertDelivery } from '@nessie/runtime'
import { enqueueQueueJob } from '@nessie/db'
import { CLIENT_TASK_REMINDER_TOPIC } from '@nessie/schemas'

export class ClientTaskClosedError extends Error {}

/** Runs in the task write transaction. Old receipts remain durable and become harmless. */
export const enqueueClientTaskReminder = async (tx: Prisma.TransactionClient,
  task: { id: string; remindAt: Date | null; reminderGeneration: number }) => {
  await tx.userAlert.updateMany({ where: { taskId: task.id, kind: 'task_due', readAt: null },
    data: { readAt: new Date() } })
  if (!task.remindAt) return
  await enqueueQueueJob(tx, { topic: CLIENT_TASK_REMINDER_TOPIC,
    idempotencyKey: `client-task-reminder:${task.id}:${task.reminderGeneration}`,
    availableAt: task.remindAt,
    payload: { taskId: task.id, generation: task.reminderGeneration } })
}

/** Idempotent bell delivery. The ordinary alert read rechecks the recipient's live team access. */
export const deliverClientTaskReminder = async (prisma: PrismaClient,
  input: { taskId: string; generation: number }, now = new Date()) => prisma.$transaction(async tx => {
  await tx.$queryRaw`SELECT id FROM tasks WHERE id = ${input.taskId}::uuid FOR UPDATE`
  const task = await tx.task.findUnique({ where: { id: input.taskId } })
  if (!task || task.reminderGeneration !== input.generation || !task.remindAt
    || task.archivedAt || !task.assigneeUserId
    || !task.clientReference || ['done', 'cancelled', 'failed'].includes(task.status)) return false
  if (task.remindAt > now) throw new QueueRetryAfterError('Client task reminder is not due yet.',
    task.remindAt.getTime() - now.getTime(), { reason: 'client_task_not_due' })
  const eventKey = `client-task-reminder:${task.id}:${input.generation}`
  const alert = await tx.userAlert.upsert({ where: { userId_eventKey: { userId: task.assigneeUserId, eventKey } },
    create: { organizationId: task.organizationId, userId: task.assigneeUserId,
      kind: 'task_due', taskId: task.id, projectId: task.projectId, eventKey }, update: {}, select: { id: true } })
  // Live in the bell, and a push under "assigned work" that opens the task.
  await queueUserAlertDelivery(tx, [alert])
  return true
})
