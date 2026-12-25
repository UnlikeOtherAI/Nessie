import { createHash, randomUUID } from 'node:crypto'

import type { Prisma } from '@prisma/client'
import { enqueueQueueJob } from '@nessie/db'
import {
  isTicketTriggerEventType,
  TicketChangedStoredConfigSchema,
  TICKET_WORK_TERMINAL_STATUSES,
  TaskEventOriginSchema,
  TRIGGER_TICKET_DISPATCH_TOPIC,
  type TriggerTicketDispatchJobPayload,
} from '@nessie/schemas'

import { resolveTaskHomeBoard } from './board-placement.js'

/**
 * The one writer of a `TaskEvent` a ticket trigger can act on.
 *
 * The event and its `trigger.ticket.dispatch` job are written in the same
 * transaction, the way `project-task-attention.ts` enqueues its alert: an
 * event can never commit without a recoverable dispatch, and a rolled-back
 * move leaves no job behind to act on a change that never happened
 * (docs/standards/ticket-work.md).
 *
 * The job is enqueued only when the ticket's project has an enabled
 * `ticket_changed` trigger, found by its indexed `scope_project_id`, or a
 * source-created issue has an enabled `board.issue_arrived` rule. An event
 * no trigger could see costs one indexed read and no queue row. Everything
 * else about the decision — which trigger, whether the origin may start or
 * steer work — is the dispatcher's, read afresh when it runs.
 */
export type TaskEventWriter = Pick<Prisma.TransactionClient, 'taskEvent' | 'task' | 'board' | 'agentTrigger' | '$executeRaw'>
  & Partial<Pick<Prisma.TransactionClient, 'workflowBinding'>>

/**
 * The description a `detail_edited` event wrote, as a hash: history never
 * copies the text, but a wake that quotes the description as its author's
 * words must know the ticket still says what that author wrote, and not what
 * a later token, agent or board sync replaced it with. Null for a cleared one.
 */
export const taskDetailSha256 = (detail: string | null): string | null =>
  detail === null ? null : createHash('sha256').update(detail).digest('hex')

/** The ticket's organisation and project, when the caller already holds them. */
export type TaskEventScope = { organizationId: string; projectId: string | null }

// Each half of a combined start must have been authorised for the same active
// rule version. Capture the opposite event *under the task lock*. Only the
// second event can match both pointers, regardless of dispatch order.
const admissionStamp = async (tx: TaskEventWriter, taskId: string, eventType: string, id: string,
  payload: Prisma.InputJsonObject) => {
  const assignment = eventType === 'assigned' || eventType === 'unassigned'
  const created = eventType === 'created'
  const assignedAtCreation = created && typeof payload.assigneeAgentId === 'string'
  if (!assignment && !created && eventType !== 'column_entered') return {}
  const task = await tx.task.update({ where: { id: taskId }, data: {
    ...(assignment ? { assignmentRevision: { increment: 1 }, assignmentEventId: id }
      : { columnEventId: id, ...(assignedAtCreation ? { assignmentEventId: id } : {}) }),
  }, select: { startGeneration: true, assigneeAgentId: true, organizationId: true, boardId: true, projectId: true,
    typeId: true, assignmentRevision: true, assignmentEventId: true, columnEventId: true,
    type: { select: { role: true } } } })
  const board = await resolveTaskHomeBoard(tx, task)
  const rules = board && board.organizationId === task.organizationId ? await tx.agentTrigger.findMany({
    where: { type: 'ticket_changed', scopeBoardId: board.id, retiredAt: null },
    select: { id: true, config: true, agentId: true, launchRevision: true, enabled: true, status: true },
  }) : []
  const assignmentTriggerIds: string[] = []
  const combined: Record<string, string> = {}
  const reviewedRules: string[] = []
  for (const rule of rules) {
    const parsed = TicketChangedStoredConfigSchema.safeParse(rule.config)
    if (!parsed.success) continue
    const config = parsed.data
    if (config.admission === 'assignment_and_column' || config.admission === 'manual') reviewedRules.push(rule.id)
    if (config.typeIds.length && (!task.typeId || !config.typeIds.includes(task.typeId))) continue
    if (task.assigneeAgentId && task.assigneeAgentId === rule.agentId && config.onAssignment) {
      assignmentTriggerIds.push(rule.id)
    }
    if (config.admission === 'assignment_and_column' && rule.enabled && rule.status === 'active'
      && task.type?.role !== 'epic') combined[rule.id] = rule.launchRevision
  }
  // End writers may already hold a standing policy lock. Never make them
  // lock the ticket. The first new half after a terminal work advances its
  // generation here, under the ticket lock already taken by the event writer.
  const combinedIds = Object.keys(combined)
  if (!created && combinedIds.length) {
    const advanced = await tx.task.updateMany({ where: { id: taskId, agentWork: { some: {
      triggerId: { in: combinedIds }, startGeneration: task.startGeneration,
      status: { in: [...TICKET_WORK_TERMINAL_STATUSES] },
    } } }, data: { startGeneration: { increment: 1 } } })
    task.startGeneration += advanced.count
  }
  if (assignment || created) await tx.task.update({ where: { id: taskId }, data: { assignmentTriggerIds },
    select: { id: true } })
  return {
    ...(assignment || created ? { assignmentTriggerIds, assignmentRevision: task.assignmentRevision } : {}),
    ...(reviewedRules.length ? { reviewedRules } : {}),
    ...(combinedIds.length ? { combined, startGeneration: task.startGeneration,
      assignmentRevision: task.assignmentRevision,
      pairedEventId: assignment ? task.columnEventId : task.assignmentEventId } : {}),
  }
}

export const recordTaskEvent = async (
  tx: TaskEventWriter,
  input: {
    taskId: string
    eventType: string
    payload: Prisma.InputJsonObject
    scope?: TaskEventScope
  },
): Promise<{ id: string }> => {
  const id = randomUUID()
  const stamp = await admissionStamp(tx, input.taskId, input.eventType, id, input.payload)
  const event = await tx.taskEvent.create({
    data: { id, taskId: input.taskId, eventType: input.eventType, payload: { ...input.payload, ...stamp } },
    select: { id: true },
  })
  if (isTicketTriggerEventType(input.eventType)) {
    await enqueueTicketTriggerDispatch(tx, { taskEventId: event.id, taskId: input.taskId, scope: input.scope,
      eventType: input.eventType, payload: input.payload })
  }
  return event
}

const enqueueTicketTriggerDispatch = async (
  tx: TaskEventWriter,
  input: { taskEventId: string; taskId: string; scope?: TaskEventScope;
    eventType: string; payload: Prisma.InputJsonObject },
): Promise<void> => {
  const scope = input.scope
    ?? await tx.task.findUnique({
      where: { id: input.taskId },
      select: { organizationId: true, projectId: true },
    })
  // A projectless ticket is on no board, so no ticket trigger can see it.
  if (!scope?.projectId) return
  const origin = TaskEventOriginSchema.safeParse(input.payload['origin'])
  const sourceId = input.eventType === 'created' && origin.success && origin.data.kind === 'source'
    ? origin.data.boardSourceId : null
  const trigger = await tx.agentTrigger.findFirst({
    where: { enabled: true, OR: [
      { type: 'ticket_changed', scopeProjectId: scope.projectId },
      ...(sourceId ? [{ type: 'event' as const, eventName: 'board.issue_arrived',
        scopeKind: 'board_source', scopeRef: sourceId }] : []),
    ] },
    select: { id: true },
  })
  if (!trigger) {
    if (!tx.workflowBinding || !['created', 'assigned', 'column_entered'].includes(input.eventType)) return
    const ticket = await tx.task.findFirst({ where: { id: input.taskId, projectId: scope.projectId },
      select: { project: { select: { teamId: true } } } })
    const teamId = ticket?.project?.teamId
    if (!teamId || !await tx.workflowBinding.findFirst({ where: { installation: {
      revokedAt: null, grantId: { not: null },
      revision: { definition: { teamId, organizationId: scope.organizationId } },
    } }, select: { id: true } })) return
  }
  const payload: TriggerTicketDispatchJobPayload = {
    organizationId: scope.organizationId,
    taskEventId: input.taskEventId,
  }
  await enqueueQueueJob(tx, {
    idempotencyKey: `${TRIGGER_TICKET_DISPATCH_TOPIC}:${input.taskEventId}`,
    payload,
    topic: TRIGGER_TICKET_DISPATCH_TOPIC,
  })
}
