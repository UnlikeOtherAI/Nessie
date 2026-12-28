import type { FastifyInstance } from 'fastify'
import { selectedTeamIdOf } from '@nessie/db'
import { type AuthorizedActionContext, isAdminActor, ProjectIdSchema, TaskStatusSchema } from '@nessie/schemas'
import { TicketSearchCursorError, triageWritableTasksWhere, withTaskBoardColumns } from '@nessie/team-admin'

import {
  SearchTasksQuerySchema, TaskIdsFilterSchema, TaskRecordSchema, TaskSearchRecordSchema, ticketSearchFiltersOf,
} from '../contracts/tasks-board.js'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { scalarQuery } from '../lib/request-input.js'
import { listTasks, searchTasksForUser, type TaskVisibility } from '../services/tasks.js'
import { triageViewer } from './task-priority.js'
import type { RouteDeps } from './types.js'

/** Collection reads. Only the search response presents each ticket's home column. */
export const registerTaskSearchRoutes = (
  app: FastifyInstance, deps: RouteDeps, readVisibilityFor: (actor: AuthorizedActionContext) => Promise<TaskVisibility>,
): void => {
  const { prisma, requireActorContext, requireUserActor, listAccessibleProjectIds } = deps

  const resolveTaskUserFilter = (
    value: string | undefined,
    actorContext: AuthorizedActionContext,
  ): string | undefined => {
    if (!value) return undefined
    return value === 'me' ? actorContext.actor.actorId : value
  }

  app.get('/api/v1/tasks', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply

    const query = scalarQuery.parse(request.query)
    const statusFilter = TaskStatusSchema.safeParse(query['status'])
    const projectFilter = ProjectIdSchema.safeParse(query['project'])
    // Unlike the loose filters above, an explicit id list that does not parse
    // is refused: silently dropping it would answer with every ticket.
    const ids = query['ids'] === undefined
      ? undefined
      : parseInput(TaskIdsFilterSchema, query['ids'], reply, 'ids')
    if (ids === null) return reply
    const tasks = await listTasks(
      prisma,
      actorContext.tenant.organizationId,
      {
        ...(ids ? { ids } : {}),
        assigneeUserId: resolveTaskUserFilter(query['assignee'], actorContext),
        ownerUserId: resolveTaskUserFilter(query['owner'], actorContext),
        status: statusFilter.success ? statusFilter.data : undefined,
        projectId: projectFilter.success ? projectFilter.data : undefined,
      },
      await readVisibilityFor(actorContext),
      actorContext.actor.actorId,
      actorContext.actionContext.uoaIdentity,
      deps.personDisplays,
    )
    if (ids && tasks.length && actorContext.actor.actorType === 'user') {
      const writable = await prisma.task.findMany({
        where: { ...triageWritableTasksWhere(triageViewer(actorContext)), id: { in: tasks.map(task => task.id) } },
        select: { id: true },
      })
      const allowed = new Set(writable.map(task => task.id))
      return createApiResponse(TaskRecordSchema.array().parse(tasks.map(task => ({
        ...task, viewerCanSetPriority: allowed.has(task.id),
      }))))
    }
    return createApiResponse(TaskRecordSchema.array().parse(tasks))
  })

  // The person's ticket list with filters, over the same bounded,
  // visibility-aware query the assistant uses; text is the shared ticket
  // matcher's. Ranked search across kinds is `GET /api/v1/messaging/search`. It is not
  // narrowed by the project selected in the current session.
  app.get('/api/v1/tasks/search', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!requireUserActor(actorContext, reply)) return reply

    const query = parseInput(SearchTasksQuerySchema, request.query ?? {}, reply)
    if (!query) return reply

    let tasks
    try {
      tasks = await searchTasksForUser(
        prisma,
        actorContext.tenant.organizationId,
        ticketSearchFiltersOf(query),
        {
          accessibleProjectIds: await listAccessibleProjectIds(actorContext),
          isOrganizationAdmin: isAdminActor(actorContext),
        },
        deps.authSecret,
        actorContext.actor.actorId,
        actorContext.actionContext.uoaIdentity,
        selectedTeamIdOf(actorContext.tenant),
        deps.personDisplays,
        undefined,
        'all',
      )
    } catch (error) {
      if (error instanceof TicketSearchCursorError) {
        sendApiError(reply, 400, 'TASK_SEARCH_CURSOR_INVALID', 'Invalid task search cursor', 'query')
        return reply
      }
      throw error
    }
    const rows = query.includeColumn === 'true' ? await withTaskBoardColumns(prisma, tasks.data) : tasks.data
    return createApiResponse(TaskSearchRecordSchema.array().parse(rows), tasks.meta)
  })
}
