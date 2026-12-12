import { routeParams } from '../lib/request-input.js'
import type { FastifyInstance, FastifyReply } from 'fastify'

import {
  CreateTaskTypeBodySchema,
  DeleteTaskTypeBodySchema,
  TaskTypeRecordSchema,
  UpdateTaskTypeBodySchema,
} from '@nessie/schemas'
import {
  createBoardTaskType,
  deleteBoardTaskType,
  isTaskTypeError,
  listBoardTaskTypes,
  projectOwningTeamId,
  publishProjectBoardUpdated,
  type TaskTypeError,
  updateBoardTaskType,
} from '@nessie/team-admin'

import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { createBoardRouteGate } from './board-route-gate.js'
import type { RouteDeps } from './types.js'

/**
 * A type refusal as its status, with `error.field` naming the body key the
 * sentence belongs beside, so the settings page and the dialog put it on the
 * field. A taken name carries the board's existing type, as a taken label does.
 */
export const sendTaskTypeError = (reply: FastifyReply, result: TaskTypeError): void => {
  switch (result.error) {
    case 'TYPE_NOT_FOUND':
      sendApiError(reply, 404, 'TYPE_NOT_FOUND', 'Type not found on this board')
      return
    case 'TYPE_NAME_TAKEN':
      sendApiError(reply, 409, 'TYPE_NAME_TAKEN', 'This board already has a type with that name.', 'name', {
        type: TaskTypeRecordSchema.parse(result.existing),
      })
      return
    case 'TYPE_REPLACEMENT_INVALID':
      // The epic rules say which choices are left: epics holding tickets can
      // only become another kind of epic, and tickets in an epic never one.
      sendApiError(
        reply,
        400,
        'TYPE_REPLACEMENT_INVALID',
        result.epicsWithChildren
          ? 'Some of these epics hold tickets, so they can only become another epic type.'
          : result.ticketsWithParent
            ? 'Some of these tickets are in an epic, so they cannot become epics.'
            : 'Choose another type of this board, or no type, for its tickets.',
        'replacementTypeId',
        {
          ...(result.epicsWithChildren ? { epicsWithChildren: result.epicsWithChildren } : {}),
          ...(result.ticketsWithParent ? { ticketsWithParent: result.ticketsWithParent } : {}),
        },
      )
      return
    case 'BOARD_ARCHIVED':
      sendApiError(reply, 409, 'BOARD_ARCHIVED', 'This board is archived and read-only.')
  }
}

/**
 * A board's ticket types (docs/standards/ticket-types-and-epics.md): read with
 * the project, changed by anyone who may change the project — the gate labels
 * and columns take. Setting a *ticket's* type is a ticket edit instead, gated
 * by `requireTaskAccess` on `PATCH /api/v1/tasks/:taskId`. Every change repaints
 * the cards through `board.updated`, ids only.
 *
 * Delete is `POST …/delete`, not a `DELETE` with a body: the replacement is a
 * required choice, the shape board removal took with `POST …/remove`.
 */
export const registerTaskTypeRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  const { prisma, realtimeHub } = deps
  const { loadBoard } = createBoardRouteGate(deps)

  const repaint = async (project: { id: string; organizationId: string }) => {
    const teamId = await projectOwningTeamId(prisma, project.id)
    if (!teamId) return
    await publishProjectBoardUpdated(realtimeHub, {
      organizationId: project.organizationId, projectId: project.id, teamId,
    })
  }

  app.get('/api/v1/tasks/projects/:projectId/boards/:boardId/types', async (request, reply) => {
    const loaded = await loadBoard(request, reply, { modify: false })
    if (!loaded) return reply
    const types = await listBoardTaskTypes(prisma, loaded.board.id)
    return createApiResponse({ types: TaskTypeRecordSchema.array().parse(types) })
  })

  app.post('/api/v1/tasks/projects/:projectId/boards/:boardId/types', async (request, reply) => {
    const loaded = await loadBoard(request, reply, { modify: true })
    if (!loaded) return reply
    const body = parseInput(CreateTaskTypeBodySchema, request.body, reply)
    if (!body) return reply
    const result = await createBoardTaskType(prisma, loaded.board, {
      ...body,
      createdByUserId: loaded.actorContext.actor.actorId,
    })
    if (isTaskTypeError(result)) {
      sendTaskTypeError(reply, result)
      return reply
    }
    await repaint(loaded.project)
    return reply.code(201).send(createApiResponse(TaskTypeRecordSchema.parse(result)))
  })

  app.patch('/api/v1/tasks/projects/:projectId/boards/:boardId/types/:typeId', async (request, reply) => {
    const loaded = await loadBoard(request, reply, { modify: true })
    if (!loaded) return reply
    const body = parseInput(UpdateTaskTypeBodySchema, request.body, reply)
    if (!body) return reply
    const { typeId } = routeParams(request.params, 'typeId')
    const result = await updateBoardTaskType(prisma, loaded.board, typeId, body)
    if (isTaskTypeError(result)) {
      sendTaskTypeError(reply, result)
      return reply
    }
    await repaint(loaded.project)
    return createApiResponse(TaskTypeRecordSchema.parse(result))
  })

  app.post('/api/v1/tasks/projects/:projectId/boards/:boardId/types/:typeId/delete', async (request, reply) => {
    const loaded = await loadBoard(request, reply, { modify: true })
    if (!loaded) return reply
    const body = parseInput(DeleteTaskTypeBodySchema, request.body, reply)
    if (!body) return reply
    const { typeId } = routeParams(request.params, 'typeId')
    const result = await deleteBoardTaskType(prisma, loaded.board, typeId, body, {
      userId: loaded.actorContext.actor.actorId,
    })
    if (isTaskTypeError(result)) {
      sendTaskTypeError(reply, result)
      return reply
    }
    await repaint(loaded.project)
    return createApiResponse(result)
  })
}
