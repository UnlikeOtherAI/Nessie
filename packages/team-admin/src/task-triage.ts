import type { Prisma, PrismaClient, TaskPriority } from '@prisma/client'
import { enqueueQueueJob, taskInTeamWhere } from '@nessie/db'
import { renumberTicketWorkQueuesForTaskInTransaction } from '@nessie/executor-manage'
import { z } from 'zod'
import type { PgRealtimeTransport } from '@nessie/runtime'
import { TaskStatusSchema, type TaskEventOrigin } from '@nessie/schemas'
import { publishTaskUpdated, taskOwningTeamId, teamScope } from './task-realtime.js'
import { projectViewerScope, type ProjectViewer } from './project-structure.js'
import type { ProjectTaskRecord } from './project-task-records.js'
import { recordTaskEvent } from './task-event-dispatch.js'

export const TICKET_PRIORITY_NOTIFY_TOPIC = 'ticket.priority.notify'
const PriorityNotification = z.object({
  eventId: z.string().uuid(), organizationId: z.string().uuid(), teamId: z.string().uuid(),
  taskId: z.string().uuid(), status: TaskStatusSchema, updatedAt: z.string().datetime(),
})

/** Fixed audience, event key and timestamp make a lost publication acknowledgement safe to replay. */
export const deliverTicketPriorityNotification = async (transport: Pick<PgRealtimeTransport, 'publishWs'>, payload: unknown) => {
  const change = PriorityNotification.parse(payload)
  await publishTaskUpdated(transport, [teamScope(change.organizationId, change.teamId)], change.taskId, change.status, {
    idempotencyKey: `${TICKET_PRIORITY_NOTIFY_TOPIC}:${change.eventId}`, timestamp: change.updatedAt,
  })
}

/** Intersect the entitled ticket read with active project membership and current source policy. */
export const triageWritableTasksWhere = (viewer: ProjectViewer): Prisma.TaskWhereInput => ({
  organizationId: viewer.organizationId,
  archivedAt: null,
  AND: [
    taskInTeamWhere(projectViewerScope(viewer)),
    { OR: [{ projectId: null }, { project: { archivedAt: null, deletedAt: null,
      ...(viewer.isOrganizationAdmin ? {} : { members: { some: { userId: viewer.userId } } }) } }] },
    { OR: [{ externalLink: null }, { externalLink: { source: { writeMode: 'read_write' } } }] },
  ],
})

export const recordPriorityChange = async (
  tx: Prisma.TransactionClient,
  task: { id: string; organizationId: string; projectId: string | null; priority: TaskPriority },
  priority: TaskPriority, by: string | null, origin: TaskEventOrigin,
) => {
  const event = await recordTaskEvent(tx, { taskId: task.id, eventType: 'priority_changed',
    payload: { ...(by ? { by } : {}), origin, from: task.priority, to: priority },
    scope: { organizationId: task.organizationId, projectId: task.projectId } })
  await renumberTicketWorkQueuesForTaskInTransaction(tx, task.id)
  return event.id
}

/** The caller first reads this ticket through the ordinary run and project disclosure gates. */
export const setTicketPriority = (
  prisma: PrismaClient, viewer: ProjectViewer,
  task: Pick<ProjectTaskRecord, 'id' | 'organizationId' | 'projectId' | 'runId' | 'status' | 'priority' | 'updatedAt'>,
  change: { expectedRevision: string; expectedPriority: TaskPriority; priority: TaskPriority }, origin: TaskEventOrigin,
) => prisma.$transaction(async tx => {
  const scope = { ...triageWritableTasksWhere(viewer), id: task.id, projectId: task.projectId, runId: task.runId }
  const expected = new Date(change.expectedRevision)
  if (expected.getTime() !== Date.parse(task.updatedAt) || change.expectedPriority !== task.priority) return 'stale' as const
  // Advance even if the two requests fall in the same millisecond.
  const updatedAt = new Date(Math.max(Date.now(), expected.getTime() + 1))
  const where = { ...scope, priority: task.priority, updatedAt: expected }
  if (change.priority === task.priority) {
    if (await tx.task.count({ where })) return { updatedAt: task.updatedAt }
  } else {
    const write = await tx.task.updateMany({ where, data: { priority: change.priority, updatedAt } })
    if (write.count) {
      const eventId = await recordPriorityChange(tx, task, change.priority, viewer.userId, origin)
      const teamId = await taskOwningTeamId(tx, task.id) ?? viewer.teamId
      await enqueueQueueJob(tx, {
        topic: TICKET_PRIORITY_NOTIFY_TOPIC, idempotencyKey: `${TICKET_PRIORITY_NOTIFY_TOPIC}:${eventId}`,
        payload: { eventId, organizationId: viewer.organizationId, teamId,
          taskId: task.id, status: task.status, updatedAt: updatedAt.toISOString() },
      })
      return { updatedAt: updatedAt.toISOString() }
    }
  }
  return await tx.task.count({ where: scope }) ? 'stale' as const : 'forbidden' as const
})
