import { routeParams } from '../lib/request-input.js'
import { isAdminActor } from '@nessie/schemas'
import { selectedTeamIdOf } from '@nessie/db'
import type { FastifyInstance } from 'fastify'

import {
  BoardTicketWorkRecordSchema,
  TaskTicketWorkRecordSchema,
  TICKET_WORK_REMINDER_READ_ONLY_SENTENCE,
  TicketWorkThreadGateSchema,
} from '@nessie/schemas'
import {
  canActorEditProjectBoards,
  cancelTicketWorkReminder,
  findBoard,
  isUuid,
  loadBoardTicketWork,
  lockTaskHomeBoard,
  recordTaskEvent,
  loadTaskTicketWork,
  loadTicketWorkThreadGate,
} from '@nessie/team-admin'

import { taskEventOriginFor } from '../lib/task-event-origin.js'
import { createApiResponse, sendApiError } from '../lib/api.js'
import { organizationPersonNames } from '../services/organization-person-names.js'
import { emitAuditEvent } from '../services/audit.js'
import { getTask } from '../services/tasks.js'
import { ticketWorkViewerEntitlements } from '../services/ticket-work-viewer.js'
import type { RouteDeps } from './types.js'

/**
 * What the project sees of an agent's ticket work
 * (docs/standards/ticket-work.md → "What the project sees").
 *
 * Every read here is gated by the ticket's, the board's or the thread's own
 * read rule, never by the owner-only Triggers routes: the person who moves a
 * ticket is told what that move did on the ticket itself. Nothing here names
 * a machine.
 */
export const registerTicketWorkRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  const {
    prisma,
    requireActorContext,
    requireUserActor,
    isProjectAccessibleToActor,
    // The same visibility the task routes read a ticket under.
    taskVisibilityFor,
  } = deps

  /** The chip in the ticket dialog: each trigger's newest work, and the last skip worth saying. */
  app.get('/api/v1/tasks/:taskId/work', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!requireUserActor(actorContext, reply)) return reply
    const { taskId } = routeParams(request.params, 'taskId')
    const task = await getTask(
      prisma,
      taskId,
      actorContext.tenant.organizationId,
      await taskVisibilityFor(actorContext),
      actorContext.actor.actorId,
      actorContext.actionContext.uoaIdentity,
      deps.personDisplays,
    )
    if (!task) {
      sendApiError(reply, 404, 'NOT_FOUND', 'Task not found')
      return reply
    }
    return createApiResponse(TaskTicketWorkRecordSchema.parse(await loadTaskTicketWork(prisma, {
      taskId: task.id,
      organizationId: actorContext.tenant.organizationId,
      teamId: selectedTeamIdOf(actorContext.tenant),
      viewerUserId: actorContext.actor.actorId,
      liveEntitlements: await ticketWorkViewerEntitlements(prisma, actorContext),
      personNames: organizationPersonNames(prisma, {
        organizationId: actorContext.tenant.organizationId,
        teamId: selectedTeamIdOf(actorContext.tenant),
        uoaIdentity: actorContext.actionContext.uoaIdentity }, deps.personDisplays),
      // The cancel route below asks the same rule with this request's role.
      isOrganizationAdmin: isAdminActor(actorContext),
    })))
  })

  app.post('/api/v1/tasks/:taskId/work/start/:triggerId', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext || !requireUserActor(actorContext, reply)) return reply
    const origin = taskEventOriginFor(request)
    const { taskId, triggerId } = routeParams(request.params, 'taskId', 'triggerId')
    const organizationId = actorContext.tenant.organizationId
    const viewerUserId = actorContext.actor.actorId
    const teamId = selectedTeamIdOf(actorContext.tenant)
    const task = origin.kind === 'session' && isUuid(taskId) && isUuid(triggerId)
      ? await getTask(prisma, taskId, organizationId, await taskVisibilityFor(actorContext),
          viewerUserId, actorContext.actionContext.uoaIdentity, deps.personDisplays)
      : null
    const projectId = task?.projectId
    const assigneeAgentId = task?.assigneeAgentId
    if (!projectId || !assigneeAgentId || !(await canActorEditProjectBoards(prisma, actorContext, projectId))) {
      return sendApiError(reply, 404, 'NOT_FOUND', 'Ticket start is unavailable')
    }
    const observed = await prisma.task.findFirst({
      where: { id: taskId, organizationId, projectId, assigneeAgentId, archivedAt: null },
      select: { assignmentRevision: true },
    })
    if (!observed) return sendApiError(reply, 409, 'TICKET_START_CHANGED', 'Ticket start is unavailable')
    const view = await loadTaskTicketWork(prisma, { taskId, organizationId, teamId, viewerUserId,
      isOrganizationAdmin: isAdminActor(actorContext) })
    if (!view.startableAssignmentTriggers?.some((trigger) => trigger.id === triggerId)) {
      return sendApiError(reply, 404, 'NOT_FOUND', 'Ticket start is unavailable')
    }
    const event = await prisma.$transaction(async (tx) => {
      const { home } = await lockTaskHomeBoard(tx, taskId)
      if (!home || home.projectId !== projectId || home.organizationId !== organizationId) return null
      const current = await tx.task.findFirst({
        where: { id: taskId, assigneeAgentId, archivedAt: null, assignmentRevision: observed.assignmentRevision },
        select: { assignmentRevision: true },
      })
      const trigger = await tx.agentTrigger.findFirst({ where: { id: triggerId, scopeBoardId: home.id,
        agentId: assigneeAgentId, type: 'ticket_changed', enabled: true, status: 'active', retiredAt: null },
        select: { id: true } })
      if (!current || !trigger) return null
      return recordTaskEvent(tx, { taskId, eventType: 'work_start_requested',
        payload: {
          by: viewerUserId, origin, triggerId, assigneeAgentId, assignmentRevision: observed.assignmentRevision,
        },
        scope: { organizationId, projectId } })
    })
    if (!event) return sendApiError(reply, 409, 'TICKET_START_CHANGED', 'Ticket start is unavailable')
    await emitAuditEvent(prisma, { actorContext, action: 'ticket.work.start_requested',
      resourceType: 'agent_trigger', resourceId: triggerId, outcome: 'success', metadata: { taskId, eventId: event.id } })
    return reply.code(202).send(createApiResponse({ eventId: event.id }))
  })

  /**
   * Cancel the agent's pending `check_back_in` on this ticket's live work: the
   * chip's Cancel. Only a person who can edit the board may — the people who
   * can move the ticket and steer its work — asked live, with this request's
   * own role; anyone else who reads the ticket sees the reminder and no door.
   */
  app.delete('/api/v1/tasks/:taskId/work/reminders/:reminderId', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!requireUserActor(actorContext, reply)) return reply
    const { taskId, reminderId } = routeParams(request.params, 'taskId', 'reminderId')
    const organizationId = actorContext.tenant.organizationId
    const task = await getTask(
      prisma,
      taskId,
      organizationId,
      await taskVisibilityFor(actorContext),
      actorContext.actor.actorId,
      actorContext.actionContext.uoaIdentity,
      deps.personDisplays,
    )
    if (!task) {
      sendApiError(reply, 404, 'NOT_FOUND', 'Task not found')
      return reply
    }
    const editor = task.projectId !== null && await canActorEditProjectBoards(prisma, actorContext, task.projectId)
    if (!editor) {
      sendApiError(reply, 403, 'TICKET_WORK_REMINDER_READ_ONLY', TICKET_WORK_REMINDER_READ_ONLY_SENTENCE)
      return reply
    }
    const cancelled = isUuid(reminderId)
      ? await cancelTicketWorkReminder(prisma, { taskId: task.id, reminderId, byUserId: actorContext.actor.actorId })
      : null
    if (!cancelled) {
      sendApiError(reply, 404, 'REMINDER_NOT_FOUND', 'This reminder already fired or was cancelled.')
      return reply
    }
    // A person stopping an agent's scheduled wake is audited like pausing a
    // trigger; the work thread says so in a row of its own.
    await emitAuditEvent(prisma, {
      actorContext,
      action: 'trigger.reminder_cancelled',
      resourceType: 'agent_reminder',
      resourceId: reminderId,
      outcome: 'success',
      metadata: { taskId: task.id, workId: cancelled.workId },
    })
    return createApiResponse({ cancelled: true })
  })

  /** The board's column badges, card dots, and whether its column menu offers "Start work with an agent…". */
  app.get('/api/v1/tasks/projects/:projectId/boards/:boardId/ticket-work', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!requireUserActor(actorContext, reply)) return reply
    const { projectId, boardId } = routeParams(request.params, 'projectId', 'boardId')
    const project = await isProjectAccessibleToActor(actorContext, projectId)
      ? await prisma.project.findFirst({
          where: { id: projectId, organizationId: actorContext.tenant.organizationId, deletedAt: null },
          select: { id: true },
        })
      : null
    const board = project ? await findBoard(prisma, project.id, boardId) : null
    if (!board) {
      sendApiError(reply, 404, 'BOARD_NOT_FOUND', 'Board not found')
      return reply
    }
    return createApiResponse(BoardTicketWorkRecordSchema.parse(await loadBoardTicketWork(prisma, {
      board,
      teamId: selectedTeamIdOf(actorContext.tenant),
      organizationId: actorContext.tenant.organizationId,
      viewerUserId: actorContext.actor.actorId,
      personNames: organizationPersonNames(prisma, {
        organizationId: actorContext.tenant.organizationId,
        teamId: selectedTeamIdOf(actorContext.tenant),
        uoaIdentity: actorContext.actionContext.uoaIdentity }, deps.personDisplays),
      // The Triggers routes' own gate (`requireOrgAdmin`), asked here so the
      // doorway is offered only to people the create would not refuse.
      viewerCanCreateTriggers: isAdminActor(actorContext),
    })))
  })

  /** Whether a thread is a ticket's work thread, and whether the viewer may write in it. */
  app.get('/api/v1/tasks/threads/:threadId/ticket-work', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!requireUserActor(actorContext, reply)) return reply
    const { threadId } = routeParams(request.params, 'threadId')
    const gate = await loadTicketWorkThreadGate(prisma, {
      threadId,
      organizationId: actorContext.tenant.organizationId,
      teamId: selectedTeamIdOf(actorContext.tenant),
      userId: actorContext.actor.actorId,
      uoaIdentity: actorContext.actionContext.uoaIdentity,
      // The message route's own gate reads this request's verified role too.
      isOrganizationAdmin: isAdminActor(actorContext),
      liveEntitlements: await ticketWorkViewerEntitlements(prisma, actorContext),
    })
    if (gate === undefined) {
      sendApiError(reply, 404, 'THREAD_NOT_FOUND', 'Thread not found')
      return reply
    }
    return createApiResponse(gate === null ? null : TicketWorkThreadGateSchema.parse(gate))
  })
}
