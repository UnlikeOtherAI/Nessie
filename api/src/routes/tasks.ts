import type { FastifyInstance, FastifyReply } from 'fastify'
import { selectedTeamIdOf } from '@nessie/db'

import { type AuthorizedActionContext, isAdminActor, ProjectIdSchema, TaskIdSchema, type TaskStatus, TaskStatusSchema } from '@nessie/schemas'
import { attributionFromActorContext } from '@nessie/runtime'
import {
  type UoaRosterDeps,
  setTicketPriority, triageWritableTasksWhere, type ProjectTaskRecord, publishTaskUpdated, readPersonColours, repaintProjectBoards, taskTeamScope,
  TicketSearchCursorError,
} from '@nessie/team-admin'
import {
  ArchiveDoneTasksBodySchema,
  AssignableUserSchema,
  AssignTaskBodySchema,
  CreateTaskBodySchema,
  MoveTaskBodySchema,
  SEARCH_TASKS_FILTERS,
  SearchTasksQuerySchema,
  ticketSearchFiltersOf,
  SetTaskIterationBodySchema,
  SetTaskPriorityBodySchema,
  TaskIdsFilterSchema,
  TaskRecordSchema,
  TaskDetailRecordSchema,
  TransitionTaskBodySchema,
  UpdateTaskBodySchema,
} from '../contracts/tasks-board.js'
import { listSelectedTeamPeople } from '../services/selected-team-people.js'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { taskEventOriginFor } from '../lib/task-event-origin.js'
import {
  archiveDoneTasks,
  assignTask,
  createHumanTask,
  getTask,
  getTaskDetail,
  listTasks,
  moveTaskToColumn,
  projectTaskForViewer,
  setTaskIteration,
  searchTasksForUser,
  taskViewerOf,
  transitionTask,
  updateTask,
} from '../services/tasks.js'
import { sendTaskActivityError } from './task-activity-gate.js'
import { withClientConversation } from '../services/comms/conversation-tickets.js'
import { sendWriteBackError } from './task-write-back-error.js'
import { getQueryEmbedding } from '../services/search-query-embedding.js'
import type { RouteDeps } from './types.js'

export const registerTaskRoutes = (
  app: FastifyInstance, deps: RouteDeps, rosterDeps: UoaRosterDeps = { assuranceResolver: deps.uoaAssuranceResolver },
): void => {
  const {
    prisma,
    requireActorContext,
    requireUserActor,
    listAccessibleProjectIds,
    taskVisibilityFor,
  } = deps

  const taskEmbeddingFor = (actorContext: AuthorizedActionContext) => {
    const model = deps.sharedModelClient?.embeddingModel
    if (!model) return undefined
    const uoaIdentity = actorContext.actionContext.uoaIdentity
    return {
      model,
      ...(uoaIdentity && actorContext.actor.actorType === 'user'
        ? { origin: { userId: actorContext.actor.actorId, uoaIdentity } }
        : {}),
    }
  }

  // The REST task mutations say so, as the checklist routes and the worker do:
  // content-free, on the ticket's own team's scope, and the refetch is the check.
  const announce = async (actorContext: AuthorizedActionContext, task: { id: string; status: TaskStatus }) =>
    publishTaskUpdated(deps.realtimeHub, [await taskTeamScope(deps.prisma, {
      organizationId: actorContext.tenant.organizationId,
      taskId: task.id,
      fallbackTeamId: selectedTeamIdOf(actorContext.tenant),
    })], task.id, task.status)

  const resolveTaskUserFilter = (
    value: string | undefined,
    actorContext: AuthorizedActionContext,
  ): string | undefined => {
    if (!value) return undefined
    return value === 'me' ? actorContext.actor.actorId : value
  }

  // Every ticket read takes `taskVisibilityFor`: inside the selected team,
  // owners see every project's tickets and everyone else their project
  // memberships (plus projectless and owned/assigned tasks).
  const canAccessProject = async (
    actorContext: AuthorizedActionContext,
    projectId: string,
  ): Promise<boolean> => (await listAccessibleProjectIds(actorContext)).includes(projectId)

  /** Whether the caller may read this ticket — also asked of an epic a write names. */
  const canReadTask = (actorContext: AuthorizedActionContext) => async (taskId: string): Promise<boolean> =>
    Boolean(await getTask(
      prisma,
      taskId,
      actorContext.tenant.organizationId,
      await taskVisibilityFor(actorContext),
      actorContext.actor.actorId,
      actorContext.actionContext.uoaIdentity,
      deps.personDisplays,
    ))

  /**
   * Gate for every task mutation. Reads were gated but the mutation handlers
   * passed org scope only, so a non-member could both tamper with another
   * project's task and read it back out of the mutation response.
   */
  const requireTaskAccess = async (
    actorContext: AuthorizedActionContext,
    taskId: string,
    reply: FastifyReply,
  ): Promise<boolean> => {
    if (await canReadTask(actorContext)(taskId)) return true
    sendApiError(reply, 404, 'NOT_FOUND', 'Task not found')
    return false
  }

  // Every ticket a route answers with names its epic only when the caller may read it.
  const shown = <T extends ProjectTaskRecord>(actorContext: AuthorizedActionContext, task: T) =>
    projectTaskForViewer(prisma, task, taskViewerOf(actorContext, deps.personDisplays))

  const triageViewer = (actor: AuthorizedActionContext) => ({
    organizationId: actor.tenant.organizationId, teamId: selectedTeamIdOf(actor.tenant),
    userId: actor.actor.actorId, isOrganizationAdmin: isAdminActor(actor),
  })

  app.get('/api/tasks', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply

    const query = request.query as Record<string, string | undefined>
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
      await taskVisibilityFor(actorContext),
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

  app.get('/api/tasks/assignees', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply

    const people = await listSelectedTeamPeople(prisma, {
      organizationId: actorContext.tenant.organizationId, teamId: selectedTeamIdOf(actorContext.tenant),
      identity: actorContext.actionContext.uoaIdentity,
    }, deps.uoaIdentityDirectory)
    const users = people.filter(person => !person.deactivatedAt).map(({ id, displayName }) => ({ id, displayName }))
    const colours = await readPersonColours(prisma, {
      organizationId: actorContext.tenant.organizationId, userIds: users.map((user) => user.id),
    })
    return createApiResponse(AssignableUserSchema.array().parse(
      users.map((user) => ({ ...user, colour: colours.get(user.id) ?? null }))))
  })

  // Search is deliberately its own human doorway over the same bounded,
  // visibility-aware query the assistant uses. It is not narrowed by the
  // project selected in the current session.
  app.get('/api/tasks/search', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!requireUserActor(actorContext, reply)) return reply

    const query = parseInput(SearchTasksQuerySchema, request.query ?? {}, reply)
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
        selectedTeamIdOf(actorContext.tenant),
        deps.personDisplays,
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

  // Archive from the board's explicit, entitled project only.
  app.post('/api/tasks/archive-done', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!requireUserActor(actorContext, reply)) return reply

    const body = parseInput(ArchiveDoneTasksBodySchema, request.body, reply)
    if (!body) return reply
    if (!(await canAccessProject(actorContext, body.projectId))) {
      sendApiError(reply, 404, 'PROJECT_NOT_FOUND', 'Project not found')
      return reply
    }

    const result = await archiveDoneTasks(prisma, {
      organizationId: actorContext.tenant.organizationId,
      projectId: body.projectId,
      boardId: body.boardId,
      olderThanDays: body.olderThanDays,
    })
    if ('error' in result) {
      sendApiError(reply, 404, 'BOARD_NOT_FOUND', 'Board not found in this project')
      return reply
    }
    // Many tickets left the board at once: one `board.updated` for the project.
    if (result.count > 0) {
      await repaintProjectBoards(prisma, deps.realtimeHub, {
        id: body.projectId, organizationId: actorContext.tenant.organizationId,
      })
    }
    return createApiResponse(result)
  })

  app.post('/api/tasks', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!requireUserActor(actorContext, reply)) return reply

    const body = parseInput(CreateTaskBodySchema, request.body, reply)
    if (!body) return reply
    // A project id is not an organisation-wide capability: creation is
    // limited to the caller's current project entitlement.
    if (body.projectId && !(await canAccessProject(actorContext, body.projectId))) {
      sendApiError(reply, 404, 'PROJECT_NOT_FOUND', 'Project not found')
      return reply
    }

    const result = await createHumanTask(prisma, {
      rosterDeps,
      actorContext,
      organizationId: actorContext.tenant.organizationId,
      createdByUserId: actorContext.actor.actorId,
      title: body.title,
      purpose: body.purpose,
      detail: body.detail,
      projectId: body.projectId,
      boardId: body.boardId,
      iterationId: body.iterationId,
      storyPoints: body.storyPoints,
      priority: body.priority,
      dueDate: body.dueDate,
      assigneeUserId: body.assigneeUserId,
      assigneeAgentId: body.assigneeAgentId,
      ownerUserId: body.ownerUserId,
      labelIds: body.labelIds,
      typeId: body.typeId,
      parentTaskId: body.parentTaskId,
      parentReadable: canReadTask(actorContext),
      attachmentIds: body.attachmentIds,
      embedding: taskEmbeddingFor(actorContext),
      origin: taskEventOriginFor(request),
    })

    if ('error' in result) {
      if (sendTaskActivityError(reply, result)) return reply
      if (result.error === 'BOARD_MANAGED') {
        sendApiError(reply, 409, result.error, 'Create native tickets on a regular board; this board is managed by its source.')
        return reply
      }
      if (
        result.error === 'PROJECT_NOT_FOUND' ||
        result.error === 'ITERATION_NOT_FOUND' ||
        result.error === 'BOARD_NOT_FOUND'
      ) {
        sendApiError(
          reply,
          404,
          result.error,
          'Project, board or iteration not found in this organization',
        )
        return reply
      }
      sendApiError(reply, 400, result.error, 'Assignee or owner is not a member of this organization')
      return reply
    }

    // A new ticket reaches every open board of its team, as a move or an edit does.
    await announce(actorContext, result)
    return reply.code(201).send(createApiResponse(TaskRecordSchema.parse(await shown(actorContext, result))))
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
      deps.personDisplays,
    )
    if (!task) {
      sendApiError(reply, 404, 'NOT_FOUND', 'Task not found')
      return reply
    }

    return createApiResponse(TaskDetailRecordSchema.parse(await withClientConversation(prisma, actorContext, task)))
  })


  app.post('/api/tasks/:taskId/assign', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!requireUserActor(actorContext, reply)) return reply

    const { taskId } = request.params as { taskId: string }
    const body = parseInput(AssignTaskBodySchema, request.body, reply)
    if (!body) return reply
    if (!(await requireTaskAccess(actorContext, taskId, reply))) return reply

    const result = await assignTask(prisma, {
      rosterDeps,
      taskId,
      organizationId: actorContext.tenant.organizationId,
      assigneeUserId: body.assigneeUserId,
      assigneeAgentId: body.assigneeAgentId,
      actorContext,
      origin: taskEventOriginFor(request),
    }, deps.encryptionKeyRing, deps.humanAuthority)

    if ('error' in result) {
      if (sendWriteBackError(reply, result)) return reply
      if (result.error === 'NOT_FOUND') {
        sendApiError(reply, 404, 'NOT_FOUND', 'Task not found')
        return reply
      }
      sendApiError(reply, 400, result.error, 'Assignee is not a member or agent of this organization')
      return reply
    }

    await announce(actorContext, result)
    return createApiResponse(TaskRecordSchema.parse(await shown(actorContext, result)))
  })

  app.post('/api/tasks/:taskId/move', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!requireUserActor(actorContext, reply)) return reply

    const { taskId } = request.params as { taskId: string }
    const body = parseInput(MoveTaskBodySchema, request.body, reply)
    if (!body) return reply
    if (!(await requireTaskAccess(actorContext, taskId, reply))) return reply

    const result = await moveTaskToColumn(prisma, {
      taskId,
      organizationId: actorContext.tenant.organizationId,
      columnId: body.columnId,
      actorId: actorContext.actor.actorId,
      position: body.position,
      actorContext,
      origin: taskEventOriginFor(request),
    }, deps.encryptionKeyRing, deps.humanAuthority)

    if ('error' in result) {
      if (sendWriteBackError(reply, result)) return reply
      // An epic that holds tickets stays on its board (EPIC_HAS_CHILDREN).
      if (sendTaskActivityError(reply, result)) return reply
      if (result.error === 'NOT_FOUND') {
        sendApiError(reply, 404, 'NOT_FOUND', 'Task not found')
        return reply
      }
      if (result.error === 'COLUMN_NOT_FOUND') {
        sendApiError(reply, 404, 'COLUMN_NOT_FOUND', 'Column not found in this task\'s project')
        return reply
      }
      // Every source refusal was answered above, so what is left is the
      // lifecycle one — and only that shape carries `from`.
      const from = 'from' in result ? result.from : undefined
      sendApiError(
        reply,
        409,
        result.error,
        `Cannot move task from ${from ?? 'unknown'} into that column`,
      )
      return reply
    }

    await announce(actorContext, result)
    return createApiResponse(TaskRecordSchema.parse(await shown(actorContext, result)))
  })

  app.post('/api/tasks/:taskId/iteration', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!requireUserActor(actorContext, reply)) return reply

    const { taskId } = request.params as { taskId: string }
    const body = parseInput(SetTaskIterationBodySchema, request.body, reply)
    if (!body) return reply
    if (!(await requireTaskAccess(actorContext, taskId, reply))) return reply

    const result = await setTaskIteration(prisma, {
      taskId,
      organizationId: actorContext.tenant.organizationId,
      iterationId: body.iterationId,
    })
    if ('error' in result) {
      // An epic stays out of sprints (EPIC_NOT_IN_ITERATION).
      if (sendTaskActivityError(reply, result)) return reply
      if (result.error === 'NOT_FOUND') {
        sendApiError(reply, 404, 'NOT_FOUND', 'Task not found')
        return reply
      }
      sendApiError(reply, 404, result.error, 'Iteration not found in this task\'s project')
      return reply
    }
    return createApiResponse(TaskRecordSchema.parse(await shown(actorContext, result)))
  })

  app.post('/api/tasks/:taskId/priority', async (request, reply) => {
    const actor = requireActorContext(request, reply)
    if (!actor || !requireUserActor(actor, reply)) return reply
    const taskId = parseInput(TaskIdSchema, (request.params as { taskId: string }).taskId, reply, 'taskId')
    const body = taskId && parseInput(SetTaskPriorityBodySchema, request.body, reply)
    if (!taskId || !body) return reply
    const task = await getTask(prisma, taskId, actor.tenant.organizationId, await taskVisibilityFor(actor),
      actor.actor.actorId, actor.actionContext.uoaIdentity, deps.personDisplays)
    if (!task) return sendApiError(reply, 404, 'NOT_FOUND', 'Task not found')
    const result = await setTicketPriority(prisma, triageViewer(actor), task, body, taskEventOriginFor(request))
    if (result === 'forbidden') return sendApiError(reply, 403, 'TASK_READ_ONLY', 'You cannot change this priority.')
    if (result === 'stale') return sendApiError(reply, 409, 'TASK_REVISION_CHANGED', 'Read the current ticket before saving.')
    await announce(actor, task)
    return createApiResponse({ id: taskId, priority: body.priority, updatedAt: result.updatedAt })
  })

  app.patch('/api/tasks/:taskId', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!requireUserActor(actorContext, reply)) return reply

    const { taskId } = request.params as { taskId: string }
    const body = parseInput(UpdateTaskBodySchema, request.body, reply)
    if (!body) return reply
    if (!(await requireTaskAccess(actorContext, taskId, reply))) return reply
    const fields = {
      ...(body.title !== undefined ? { title: body.title } : {}),
      ...(body.purpose !== undefined ? { purpose: body.purpose } : {}),
      ...(body.detail !== undefined ? { detail: body.detail } : {}),
      ...(body.priority !== undefined ? { priority: body.priority } : {}),
      ...(body.dueDate !== undefined ? { dueDate: body.dueDate } : {}),
      ...(body.archivedAt !== undefined ? { archivedAt: body.archivedAt } : {}),
      ...(body.storyPoints !== undefined ? { storyPoints: body.storyPoints } : {}),
      ...(body.fieldValues !== undefined ? { fieldValues: body.fieldValues } : {}),
      ...(body.labelIds !== undefined ? { labelIds: body.labelIds } : {}),
      ...(body.typeId !== undefined ? { typeId: body.typeId } : {}),
      ...(body.parentTaskId !== undefined ? { parentTaskId: body.parentTaskId } : {}),
      ...(body.attachmentIds !== undefined ? { attachmentIds: body.attachmentIds } : {}),
    }
    if (Object.keys(fields).length === 0) {
      sendApiError(reply, 400, 'NO_FIELDS', 'No updatable fields provided')
      return reply
    }

    const result = await updateTask(prisma, {
      taskId,
      organizationId: actorContext.tenant.organizationId,
      fields,
      actorId: actorContext.actor.actorId,
      actorContext,
      embedding: taskEmbeddingFor(actorContext),
      origin: taskEventOriginFor(request),
      parentReadable: canReadTask(actorContext),
    }, deps.encryptionKeyRing, deps.humanAuthority)
    if ('error' in result) {
      if (sendWriteBackError(reply, result)) return reply
      if (sendTaskActivityError(reply, result)) return reply
      // A refused custom field value says which field and why; anything else
      // about a task the caller could reach is a missing task.
      if (result.error === 'FIELD_UNKNOWN') {
        sendApiError(reply, 400, 'FIELD_UNKNOWN', 'That field is not defined on this project')
        return reply
      }
      if (result.error === 'FIELD_VALUE_INVALID') {
        sendApiError(reply, 400, 'FIELD_VALUE_INVALID', `Field value refused: ${result.reason}`)
        return reply
      }
      sendApiError(reply, 404, 'NOT_FOUND', 'Task not found')
      return reply
    }
    await announce(actorContext, result)
    return createApiResponse(TaskRecordSchema.parse(await shown(actorContext, result)))
  })

  app.post('/api/tasks/:taskId/transition', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!requireUserActor(actorContext, reply)) return reply

    const { taskId } = request.params as { taskId: string }
    const body = parseInput(TransitionTaskBodySchema, request.body, reply)
    if (!body) return reply
    if (!(await requireTaskAccess(actorContext, taskId, reply))) return reply

    const result = await transitionTask(prisma, {
      taskId,
      organizationId: actorContext.tenant.organizationId,
      status: body.status,
      actorId: actorContext.actor.actorId,
      origin: taskEventOriginFor(request),
    }, deps.encryptionKeyRing, deps.humanAuthority)

    if ('error' in result) {
      if (sendWriteBackError(reply, result)) return reply
      if (result.error === 'NOT_FOUND') {
        sendApiError(reply, 404, 'NOT_FOUND', 'Task not found')
        return reply
      }
      if (result.error === 'SOURCE_MANAGED_COLUMN_REQUIRED') {
        sendApiError(reply, 409, result.error, 'Choose a managed Linear column to change this ticket state.')
        return reply
      }
      sendApiError(
        reply,
        409,
        result.error,
        `Cannot transition task from ${('from' in result ? result.from : undefined) ?? 'unknown'} to ${body.status}`,
      )
      return reply
    }

    return createApiResponse(TaskRecordSchema.parse(await shown(actorContext, result)))
  })
}
