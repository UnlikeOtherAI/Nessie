import type { FastifyInstance, FastifyReply } from 'fastify'
import { z } from 'zod'

import { type AuthorizedActionContext, type TaskStatus } from '@nessie/schemas'
import { publishTaskUpdated, type ProjectTaskRecord } from '@nessie/team-admin'
import { createApiResponse, parseInput, sendApiError, sendCreated } from '../../../platform/http.js'
import { taskEventOriginFor } from '../../../platform/lib.js'
import {
  ArchiveDoneTasksBodySchema,
  AssignTaskBodySchema,
  CreateTaskBodySchema,
  MoveTaskBodySchema,
  SetTaskIterationBodySchema,
  TaskRecordSchema,
  TransitionTaskBodySchema,
  UpdateTaskBodySchema,
} from '../contracts/tasks-board.js'
import type { TasksSectionDeps } from '../deps.js'
import {
  archiveDoneTasks,
  assignTask,
  createHumanTask,
  getTask,
  moveTaskToColumn,
  projectTaskForViewer,
  setTaskIteration,
  taskViewerOf,
  transitionTask,
  updateTask,
} from '../services/tasks.js'
import { sendTaskActivityError } from './task-activity-gate.js'
import { registerTaskReadRoutes } from './task-reads.js'

const TaskIdParamsSchema = z.object({ taskId: z.string().min(1) })


/**
 * A source refusal, in words that name the remedy. Synchronous by design: the
 * drag snaps back with the reason rather than a toast contradicting a board
 * the reader has already moved on from.
 */
const sendWriteBackError = (
  reply: Parameters<typeof sendApiError>[0],
  result: { error: string; detail?: string; code?: string },
): boolean => {
  switch (result.error) {
    case 'SOURCE_READ_ONLY':
      sendApiError(reply, 409, 'SOURCE_READ_ONLY', result.detail ?? 'That source is read only.')
      return true
    case 'SOURCE_REJECTED':
      sendApiError(
        reply,
        409,
        'SOURCE_REJECTED',
        result.detail ?? 'The provider refused that change.',
      )
      return true
    case 'ASSIGNEE_NOT_LINKED':
      sendApiError(
        reply,
        409,
        'ASSIGNEE_NOT_LINKED',
        result.detail ?? 'That assignee is not linked to a provider account.',
      )
      return true
    case 'SOURCE_UNAVAILABLE':
      sendApiError(
        reply,
        502,
        'SOURCE_UNAVAILABLE',
        result.detail ?? 'The provider could not be reached.',
      )
      return true
    default:
      return false
  }
}

export const registerTaskRoutes = (
  app: FastifyInstance,
  deps: Pick<
    TasksSectionDeps,
    | 'authSecret'
    | 'encryptionKeyRing'
    | 'listAccessibleProjectIds'
    | 'prisma'
    | 'realtimeHub'
    | 'requireActorContext'
    | 'requireUserActor'
    | 'sharedModelClient'
  >,
): void => {
  const {
    prisma,
    requireActorContext,
    requireUserActor,
    listAccessibleProjectIds,
  } = deps

  registerTaskReadRoutes(app, deps)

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
  // content-free, on the organisation scope, and the refetch is the check.
  const announce = (actorContext: AuthorizedActionContext, task: { id: string; status: TaskStatus }) =>
    publishTaskUpdated(deps.realtimeHub, [
      { kind: 'organization', organizationId: actorContext.tenant.organizationId },
    ], task.id, task.status)

  // Owners see every task in the org; everyone else is limited to their project
  // memberships (plus projectless and owned/assigned tasks).
  const taskVisibilityFor = async (actorContext: AuthorizedActionContext) => {
    const accessible = await listAccessibleProjectIds(actorContext)
    return accessible === 'all'
      ? undefined
      : { accessibleProjectIds: accessible, actorUserId: actorContext.actor.actorId }
  }

  const canAccessProject = async (
    actorContext: AuthorizedActionContext,
    projectId: string,
  ): Promise<boolean> => {
    const accessible = await listAccessibleProjectIds(actorContext)
    return accessible === 'all' || accessible.includes(projectId)
  }

  /** Whether the caller may read this ticket — also asked of an epic a write names. */
  const canReadTask = (actorContext: AuthorizedActionContext) => async (taskId: string): Promise<boolean> =>
    Boolean(await getTask(
      prisma,
      taskId,
      actorContext.tenant.organizationId,
      await taskVisibilityFor(actorContext),
      actorContext.actor.actorId,
      actorContext.actionContext.uoaIdentity,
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
    projectTaskForViewer(prisma, task, taskViewerOf(actorContext))

  // Archive from the board's explicit, entitled project only.
  app.post('/archive-done', async (request, reply) => {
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
    return createApiResponse(result)
  })

  app.post('/', async (request, reply) => {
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

    return sendCreated(reply, TaskRecordSchema.parse(await shown(actorContext, result)))
  })

  app.post('/:taskId/assign', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!requireUserActor(actorContext, reply)) return reply

    const params = parseInput(TaskIdParamsSchema, request.params, reply, 'params')
    if (!params) return reply
    const { taskId } = params
    const body = parseInput(AssignTaskBodySchema, request.body, reply)
    if (!body) return reply
    if (!(await requireTaskAccess(actorContext, taskId, reply))) return reply

    const result = await assignTask(prisma, {
      taskId,
      organizationId: actorContext.tenant.organizationId,
      assigneeUserId: body.assigneeUserId,
      assigneeAgentId: body.assigneeAgentId,
      actorContext,
      origin: taskEventOriginFor(request),
    }, deps.encryptionKeyRing)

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

  app.post('/:taskId/move', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!requireUserActor(actorContext, reply)) return reply

    const params = parseInput(TaskIdParamsSchema, request.params, reply, 'params')
    if (!params) return reply
    const { taskId } = params
    const body = parseInput(MoveTaskBodySchema, request.body, reply)
    if (!body) return reply
    if (!(await requireTaskAccess(actorContext, taskId, reply))) return reply

    const result = await moveTaskToColumn(prisma, {
      taskId,
      organizationId: actorContext.tenant.organizationId,
      columnId: body.columnId,
      actorId: actorContext.actor.actorId,
      position: body.position,
      origin: taskEventOriginFor(request),
    }, deps.encryptionKeyRing)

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

  app.post('/:taskId/iteration', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!requireUserActor(actorContext, reply)) return reply

    const params = parseInput(TaskIdParamsSchema, request.params, reply, 'params')
    if (!params) return reply
    const { taskId } = params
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

  app.patch('/:taskId', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!requireUserActor(actorContext, reply)) return reply

    const params = parseInput(TaskIdParamsSchema, request.params, reply, 'params')
    if (!params) return reply
    const { taskId } = params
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
      embedding: taskEmbeddingFor(actorContext),
      origin: taskEventOriginFor(request),
      parentReadable: canReadTask(actorContext),
    }, deps.encryptionKeyRing)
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

  app.post('/:taskId/transition', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!requireUserActor(actorContext, reply)) return reply

    const params = parseInput(TaskIdParamsSchema, request.params, reply, 'params')
    if (!params) return reply
    const { taskId } = params
    const body = parseInput(TransitionTaskBodySchema, request.body, reply)
    if (!body) return reply
    if (!(await requireTaskAccess(actorContext, taskId, reply))) return reply

    const result = await transitionTask(prisma, {
      taskId,
      organizationId: actorContext.tenant.organizationId,
      status: body.status,
      actorId: actorContext.actor.actorId,
      origin: taskEventOriginFor(request),
    })

    if ('error' in result) {
      if (result.error === 'NOT_FOUND') {
        sendApiError(reply, 404, 'NOT_FOUND', 'Task not found')
        return reply
      }
      sendApiError(
        reply,
        409,
        result.error,
        `Cannot transition task from ${result.from ?? 'unknown'} to ${body.status}`,
      )
      return reply
    }

    return createApiResponse(TaskRecordSchema.parse(await shown(actorContext, result)))
  })
}
