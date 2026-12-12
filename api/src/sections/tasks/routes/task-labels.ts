import type { FastifyInstance, FastifyReply } from 'fastify'
import { z } from 'zod'

import {
  CreateTaskLabelBodySchema,
  TaskLabelRecordSchema,
  UpdateTaskLabelBodySchema,
} from '@nessie/schemas'
import { publishProjectBoardUpdated } from '@nessie/team-admin'

import { createApiResponse, parseInput, sendApiError, sendCreated, sendNoContent } from '../../../platform/http.js'
import type { TasksSectionDeps } from '../deps.js'
import {
  createBoardLabel,
  deleteBoardLabel,
  isTaskLabelError,
  listBoardLabels,
  listProjectLabels,
  updateBoardLabel,
} from '../services/task-labels.js'
import { createBoardRouteGate } from './board-route-gate.js'

const LabelIdParamsSchema = z.object({ labelId: z.string().min(1) })

/**
 * Labels belong to a board. Reading them is reading the project; creating,
 * renaming, recolouring and deleting are changing it (any member, or an
 * organisation owner/admin), one path deeper — the board must be the
 * project's or it is `BOARD_NOT_FOUND` (`createBoardRouteGate`).
 * `GET /api/v1/tasks/projects/:projectId/labels` stays as the project-wide read (every
 * board's, each naming its `boardId`). Every change repaints the cards
 * through `board.updated`.
 */
export const registerTaskLabelRoutes = (
  app: FastifyInstance,
  deps: Pick<
    TasksSectionDeps,
    | 'isProjectAccessibleToActor'
    | 'prisma'
    | 'realtimeHub'
    | 'requireActorContext'
    | 'requireProjectModifier'
    | 'requireUserActor'
  >,
): void => {
  const { prisma, realtimeHub } = deps
  const { loadBoard, loadProject } = createBoardRouteGate(deps)

  const sendLabelError = (
    reply: FastifyReply,
    result: { error: 'LABEL_NOT_FOUND' } | { error: 'LABEL_NAME_TAKEN'; existing: unknown },
  ): void => {
    if (result.error === 'LABEL_NOT_FOUND') {
      sendApiError(reply, 404, 'LABEL_NOT_FOUND', 'Label not found')
      return
    }
    // The existing label rides along so a picker can select it instead.
    sendApiError(reply, 409, 'LABEL_NAME_TAKEN', 'This board already has a label with that name.', 'name', {
      label: TaskLabelRecordSchema.parse(result.existing),
    })
  }

  const repaint = (project: { id: string; organizationId: string }) =>
    publishProjectBoardUpdated(realtimeHub, { organizationId: project.organizationId, projectId: project.id })

  app.get('/projects/:projectId/labels', async (request, reply) => {
    const loaded = await loadProject(request, reply, { modify: false })
    if (!loaded) return reply
    const labels = await listProjectLabels(prisma, loaded.project.id)
    return createApiResponse({ labels: TaskLabelRecordSchema.array().parse(labels) })
  })

  app.get('/projects/:projectId/boards/:boardId/labels', async (request, reply) => {
    const loaded = await loadBoard(request, reply, { modify: false })
    if (!loaded) return reply
    const labels = await listBoardLabels(prisma, loaded.board.id)
    return createApiResponse({ labels: TaskLabelRecordSchema.array().parse(labels) })
  })

  app.post('/projects/:projectId/boards/:boardId/labels', async (request, reply) => {
    const loaded = await loadBoard(request, reply, { modify: true })
    if (!loaded) return reply
    const body = parseInput(CreateTaskLabelBodySchema, request.body, reply)
    if (!body) return reply
    const result = await createBoardLabel(prisma, loaded.board, {
      ...body,
      createdByUserId: loaded.actorContext.actor.actorId,
    })
    if (isTaskLabelError(result)) {
      sendLabelError(reply, result)
      return reply
    }
    await repaint(loaded.project)
    return sendCreated(reply, TaskLabelRecordSchema.parse(result))
  })

  app.patch('/projects/:projectId/boards/:boardId/labels/:labelId', async (request, reply) => {
    const loaded = await loadBoard(request, reply, { modify: true })
    if (!loaded) return reply
    const body = parseInput(UpdateTaskLabelBodySchema, request.body, reply)
    if (!body) return reply
    const params = parseInput(LabelIdParamsSchema, request.params, reply, 'params')
    if (!params) return reply
    const { labelId } = params
    const result = await updateBoardLabel(prisma, loaded.board, labelId, body)
    if (isTaskLabelError(result)) {
      sendLabelError(reply, result)
      return reply
    }
    await repaint(loaded.project)
    return createApiResponse(TaskLabelRecordSchema.parse(result))
  })

  app.delete('/projects/:projectId/boards/:boardId/labels/:labelId', async (request, reply) => {
    const loaded = await loadBoard(request, reply, { modify: true })
    if (!loaded) return reply
    const params = parseInput(LabelIdParamsSchema, request.params, reply, 'params')
    if (!params) return reply
    const { labelId } = params
    const result = await deleteBoardLabel(prisma, loaded.board, labelId)
    if ('error' in result) {
      sendLabelError(reply, result)
      return reply
    }
    await repaint(loaded.project)
    return sendNoContent(reply)
  })
}
