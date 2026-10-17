import type { FastifyInstance } from 'fastify'
import { selectedTeamIdOf } from '@nessie/db'
import { type AuthorizedActionContext, ProjectIdSchema, TaskStatusSchema } from '@nessie/schemas'
import { attributionFromActorContext } from '@nessie/runtime'
import {
  AssignableUserSchema,
  SEARCH_TASKS_FILTERS,
  SearchTasksQuerySchema,
  TaskDetailRecordSchema,
  TaskIdsFilterSchema,
  TaskRecordSchema,
  ticketSearchFiltersOf,
} from '../contracts/tasks-board.js'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { getQueryEmbedding } from '../services/search-query-embedding.js'
import {
  getTaskDetail,
  listAssignableUsers,
  listTasks,
  searchTasksForUser,
} from '../services/tasks.js'
import { TicketSearchCursorError } from '@nessie/team-admin'
import type { RouteDeps } from './types.js'

type TaskReadRouteDeps = Pick<RouteDeps,
  | 'authSecret'
  | 'listAccessibleProjectIds'
  | 'prisma'
  | 'requireActorContext'
  | 'requireUserActor'
  | 'sharedModelClient'
  | 'taskVisibilityFor'
>

const resolveTaskUserFilter = (
  value: string | undefined,
  actorContext: AuthorizedActionContext,
): string | undefined => {
  if (!value) return undefined
  return value === 'me' ? actorContext.actor.actorId : value
}

export const registerTaskReadRoutes = (app: FastifyInstance, deps: TaskReadRouteDeps): void => {
  const { prisma, requireActorContext, requireUserActor, listAccessibleProjectIds, taskVisibilityFor } = deps

  app.get('/api/tasks', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const query = request.query as Record<string, string | undefined>
    const statusFilter = TaskStatusSchema.safeParse(query['status'])
    const projectFilter = ProjectIdSchema.safeParse(query['project'])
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
      await taskVisibilityFor(actorContext),
      actorContext.actor.actorId,
      actorContext.actionContext.uoaIdentity,
    )
    return createApiResponse(TaskRecordSchema.array().parse(tasks))
  })

  app.get('/api/tasks/assignees', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const users = await listAssignableUsers(prisma, {
      organizationId: actorContext.tenant.organizationId,
      teamId: selectedTeamIdOf(actorContext.tenant),
      uoaIdentity: actorContext.actionContext.uoaIdentity,
    })
    return createApiResponse(AssignableUserSchema.array().parse(users))
  })

  app.get('/api/tasks/search', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!requireUserActor(actorContext, reply)) return reply
    const query = parseInput(SearchTasksQuerySchema, request.query ?? {}, reply)
    if (!query) return reply
    const mode = query.mode ?? 'fulltext'
    const filters = ticketSearchFiltersOf(query)
    if (mode === 'semantic' && SEARCH_TASKS_FILTERS.some((key) => query[key] !== undefined)) {
      sendApiError(reply, 400, 'SEARCH_FILTERS_FULLTEXT_ONLY', 'Filters apply to full-text search only', 'query')
      return reply
    }
    let tasks
    try {
      const queryEmbedding = mode === 'semantic'
        ? await getQueryEmbedding(
            deps.sharedModelClient,
            filters.text ?? '',
            attributionFromActorContext(actorContext, { systemComponent: 'global-search' }),
          )
        : null
      tasks = await searchTasksForUser(
        prisma,
        actorContext.tenant.organizationId,
        filters,
        await listAccessibleProjectIds(actorContext),
        deps.authSecret,
        actorContext.actor.actorId,
        actorContext.actionContext.uoaIdentity,
        selectedTeamIdOf(actorContext.tenant),
        { embeddingModel: deps.sharedModelClient?.embeddingModel ?? null, mode, queryEmbedding },
      )
    } catch (error) {
      if (error instanceof TicketSearchCursorError) {
        sendApiError(reply, 400, 'TASK_SEARCH_CURSOR_INVALID', 'Invalid task search cursor', 'query')
        return reply
      }
      throw error
    }
    return createApiResponse(TaskRecordSchema.array().parse(tasks.data), tasks.meta)
  })

  app.get('/api/tasks/:taskId', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const { taskId } = request.params as { taskId: string }
    const task = await getTaskDetail(
      prisma,
      taskId,
      actorContext.tenant.organizationId,
      await taskVisibilityFor(actorContext),
      actorContext.actor.actorId,
      actorContext.actionContext.uoaIdentity,
    )
    if (!task) {
      sendApiError(reply, 404, 'NOT_FOUND', 'Task not found')
      return reply
    }
    return createApiResponse(TaskDetailRecordSchema.parse(task))
  })
}
