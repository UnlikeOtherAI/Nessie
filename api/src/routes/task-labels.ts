import type { FastifyInstance, FastifyReply } from 'fastify'

import {
  CreateTaskLabelBodySchema,
  TaskLabelRecordSchema,
  UpdateTaskLabelBodySchema,
} from '@nessie/schemas'
import { projectOwningTeamId, publishProjectBoardUpdated } from '@nessie/team-admin'

import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import {
  createBoardLabel,
  deleteBoardLabel,
  isTaskLabelError,
  listBoardLabels,
  listProjectLabels,
  updateBoardLabel,
} from '../services/task-labels.js'
import { createBoardRouteGate } from './board-route-gate.js'
import type { RouteDeps } from './types.js'

/**
 * Labels belong to a board. Reading them is reading the project; creating,
 * renaming, recolouring and deleting are changing it (any member, or an
 * organisation owner/admin), one path deeper — the board must be the
 * project's or it is `BOARD_NOT_FOUND` (`createBoardRouteGate`).
 * `GET /api/projects/:projectId/labels` stays as the project-wide read (every
 * board's, each naming its `boardId`). Every change repaints the cards
 * through `board.updated`.
 */
export const registerTaskLabelRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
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

  const repaint = async (project: { id: string; organizationId: string }) => {
    const teamId = await projectOwningTeamId(prisma, project.id)
    if (!teamId) return
    await publishProjectBoardUpdated(realtimeHub, {
      organizationId: project.organizationId, projectId: project.id, teamId,
    })
  }

  app.get('/api/projects/:projectId/labels', async (request, reply) => {
    const loaded = await loadProject(request, reply, { modify: false })
    if (!loaded) return reply
    const labels = await listProjectLabels(prisma, loaded.project.id)
    return createApiResponse({ labels: TaskLabelRecordSchema.array().parse(labels) })
  })

  app.get('/api/projects/:projectId/boards/:boardId/labels', async (request, reply) => {
    const loaded = await loadBoard(request, reply, { modify: false })
    if (!loaded) return reply
    const labels = await listBoardLabels(prisma, loaded.board.id)
    return createApiResponse({ labels: TaskLabelRecordSchema.array().parse(labels) })
  })

  app.post('/api/projects/:projectId/boards/:boardId/labels', async (request, reply) => {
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
    return reply.code(201).send(createApiResponse(TaskLabelRecordSchema.parse(result)))
  })

  app.patch('/api/projects/:projectId/boards/:boardId/labels/:labelId', async (request, reply) => {
    const loaded = await loadBoard(request, reply, { modify: true })
    if (!loaded) return reply
    const body = parseInput(UpdateTaskLabelBodySchema, request.body, reply)
    if (!body) return reply
    const { labelId } = request.params as { labelId: string }
    const result = await updateBoardLabel(prisma, loaded.board, labelId, body)
    if (isTaskLabelError(result)) {
      sendLabelError(reply, result)
      return reply
    }
    await repaint(loaded.project)
    return createApiResponse(TaskLabelRecordSchema.parse(result))
  })

  app.delete('/api/projects/:projectId/boards/:boardId/labels/:labelId', async (request, reply) => {
    const loaded = await loadBoard(request, reply, { modify: true })
    if (!loaded) return reply
    const { labelId } = request.params as { labelId: string }
    const result = await deleteBoardLabel(prisma, loaded.board, labelId)
    if ('error' in result) {
      sendLabelError(reply, result)
      return reply
    }
    await repaint(loaded.project)
    return reply.code(204).send()
  })
}
