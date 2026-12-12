import type { FastifyInstance } from 'fastify'
import { z } from 'zod'

import { type AuthorizedActionContext, ProjectIdSchema, TaskStatusSchema } from '@nessie/schemas'
import { attributionFromActorContext } from '@nessie/runtime'
import { TicketSearchCursorError } from '@nessie/team-admin'

import { createApiResponse, parseInput, sendApiError } from '../../../platform/http.js'
import { getQueryEmbedding } from '../../../platform/search-embedding.js'
import {
  AssignableUserSchema,
  SEARCH_TASKS_FILTERS,
  SearchTasksQuerySchema,
  TaskDetailRecordSchema,
  TaskIdsFilterSchema,
  TaskRecordSchema,
  ticketSearchFiltersOf,
} from '../contracts/tasks-board.js'
import type { TasksSectionDeps } from '../deps.js'
import {
  getTaskDetail,
  listAssignableUsers,
  listTasks,
  searchTasksForUser,
} from '../services/tasks.js'

const TaskIdParamsSchema = z.object({ taskId: z.string().min(1) })
const ListTasksQuerySchema = z.object({
  status: z.string().optional(),
  project: z.string().optional(),
  ids: z.string().optional(),
  assignee: z.string().optional(),
  owner: z.string().optional(),
})

export type TaskReadRouteDeps = Pick<
  TasksSectionDeps,
  | 'authSecret'
  | 'listAccessibleProjectIds'
  | 'prisma'
  | 'requireActorContext'
  | 'requireUserActor'
  | 'sharedModelClient'
>

/**
 * Task reads, assignees, search, and detail — split from `routes/tasks.ts`
 * (which owns task writes) so read and write surfaces stay cohesive and under
 * the 500-line file cap.
 */
export const registerTaskReadRoutes = (
  app: FastifyInstance,
  deps: TaskReadRouteDeps,
): void => {
  const {
    prisma,
    requireActorContext,
    requireUserActor,
    listAccessibleProjectIds,
  } = deps

  const resolveTaskUserFilter = (
    value: string | undefined,
    actorContext: AuthorizedActionContext,
  ): string | undefined => {
    if (!value) return undefined
    return value === 'me' ? actorContext.actor.actorId : value
  }

  // Owners see every task in the org; everyone else is limited to their project
  // memberships (plus projectless and owned/assigned tasks).
  const taskVisibilityFor = async (actorContext: AuthorizedActionContext) => {
    const accessible = await listAccessibleProjectIds(actorContext)
    return accessible === 'all'
      ? undefined
      : { accessibleProjectIds: accessible, actorUserId: actorContext.actor.actorId }
  }

  app.get('/', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply

    const query = parseInput(ListTasksQuerySchema, request.query ?? {}, reply, 'query')
    if (!query) return reply
    const statusFilter = TaskStatusSchema.safeParse(query.status)
    const projectFilter = ProjectIdSchema.safeParse(query.project)
    // Unlike the loose filters above, an explicit id list that does not parse
    // is refused: silently dropping it would answer with every ticket.
    const ids = query.ids === undefined
      ? undefined
      : parseInput(TaskIdsFilterSchema, query.ids, reply, 'ids')
    if (ids === null) return reply
    const tasks = await listTasks(
      prisma,
      actorContext.tenant.organizationId,
      {
        ...(ids ? { ids } : {}),
        assigneeUserId: resolveTaskUserFilter(query.assignee, actorContext),
        ownerUserId: resolveTaskUserFilter(query.owner, actorContext),
        status: statusFilter.success ? statusFilter.data : undefined,
        projectId: projectFilter.success ? projectFilter.data : undefined,
      },
      await taskVisibilityFor(actorContext),
      actorContext.actor.actorId,
      actorContext.actionContext.uoaIdentity,
    )
    return createApiResponse(TaskRecordSchema.array().parse(tasks))
  })

  app.get('/assignees', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply

    const users = await listAssignableUsers(prisma, actorContext.tenant.organizationId)
    return createApiResponse(AssignableUserSchema.array().parse(users))
  })

  // Search is deliberately its own human doorway over the same bounded,
  // visibility-aware query the assistant uses. It is not narrowed by the
  // project selected in the current session.
  app.get('/search', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!requireUserActor(actorContext, reply)) return reply

    const query = parseInput(SearchTasksQuerySchema, request.query ?? {}, reply, 'query')
    if (!query) return reply
    const mode = query.mode ?? 'fulltext'
    const filters = ticketSearchFiltersOf(query)
    // Semantic search takes no filters; answering one unfiltered would be a lie.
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
            attributionFromActorContext(actorContext, {
              systemComponent: 'global-search',
            }),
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
        {
          embeddingModel: deps.sharedModelClient?.embeddingModel ?? null,
          mode,
          queryEmbedding,
        },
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

  app.get('/:taskId', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply

    const params = parseInput(TaskIdParamsSchema, request.params, reply, 'params')
    if (!params) return reply
    const { taskId } = params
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
