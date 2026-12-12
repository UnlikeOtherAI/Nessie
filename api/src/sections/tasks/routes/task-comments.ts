import type { FastifyInstance } from 'fastify'
import { z } from 'zod'

import {
  CreateTaskCommentBodySchema,
  TaskCommentListSchema,
  TaskCommentRecordSchema,
  UpdateTaskCommentBodySchema,
} from '@nessie/schemas'
import { publishTaskActivity } from '@nessie/team-admin'

import { createApiResponse, parseInput, sendCreated, sendNoContent } from '../../../platform/http.js'
import type { TasksSectionDeps } from '../deps.js'
import {
  createTaskComment,
  createTaskCommentWriteBack,
  deleteTaskComment,
  listTaskComments,
  updateTaskComment,
} from '../services/task-comments.js'
import { createTaskActivityGate, sendTaskActivityError } from './task-activity-gate.js'

const TaskIdParamsSchema = z.object({ taskId: z.string().min(1) })
const TaskCommentParamsSchema = z.object({
  taskId: z.string().min(1),
  commentId: z.string().min(1),
})

const ListQuerySchema = z.object({
  cursor: z.string().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
})

/**
 * A ticket's comments. Reading and adding are anyone who can read the task;
 * editing and deleting are the author's alone — decided by the shared
 * functions, which the MCP tools and the worker's ticket tools call too.
 */
export const registerTaskCommentRoutes = (
  app: FastifyInstance,
  deps: Pick<
    TasksSectionDeps,
    | 'encryptionKeyRing'
    | 'listAccessibleProjectIds'
    | 'prisma'
    | 'realtimeHub'
    | 'requireActorContext'
    | 'requireUserActor'
  >,
): void => {
  const { prisma, realtimeHub } = deps
  const gate = createTaskActivityGate(deps)

  const publish = (organizationId: string, taskId: string, projectId: string | null) =>
    publishTaskActivity(realtimeHub, { organizationId, taskId, projectId })

  app.get('/:taskId/comments', async (request, reply) => {
    const params = parseInput(TaskIdParamsSchema, request.params, reply, 'params')
    if (!params) return reply
    const { taskId } = params
    const query = parseInput(ListQuerySchema, request.query ?? {}, reply, 'query')
    if (!query) return reply
    const access = await gate(request, reply, taskId)
    if (!access) return reply
    const result = await listTaskComments(prisma, access.actor, { taskId, ...query })
    if ('error' in result) {
      sendTaskActivityError(reply, result)
      return reply
    }
    return createApiResponse(TaskCommentListSchema.parse(result))
  })

  app.post('/:taskId/comments', async (request, reply) => {
    const params = parseInput(TaskIdParamsSchema, request.params, reply, 'params')
    if (!params) return reply
    const { taskId } = params
    const body = parseInput(CreateTaskCommentBodySchema, request.body, reply)
    if (!body) return reply
    const access = await gate(request, reply, taskId)
    if (!access) return reply
    const result = await createTaskComment(prisma, access.actor, { taskId, ...body }, {
      writeBack: createTaskCommentWriteBack(prisma, deps.encryptionKeyRing),
    })
    if ('error' in result) {
      sendTaskActivityError(reply, result)
      return reply
    }
    await publish(access.actor.organizationId, taskId, result.projectId)
    return sendCreated(reply, TaskCommentRecordSchema.parse(result.comment))
  })

  app.patch('/:taskId/comments/:commentId', async (request, reply) => {
    const params = parseInput(TaskCommentParamsSchema, request.params, reply, 'params')
    if (!params) return reply
    const { taskId, commentId } = params
    const body = parseInput(UpdateTaskCommentBodySchema, request.body, reply)
    if (!body) return reply
    const access = await gate(request, reply, taskId)
    if (!access) return reply
    const result = await updateTaskComment(prisma, access.actor, { taskId, commentId, body: body.body }, {
      writeBack: createTaskCommentWriteBack(prisma, deps.encryptionKeyRing),
    })
    if ('error' in result) {
      sendTaskActivityError(reply, result)
      return reply
    }
    await publish(access.actor.organizationId, taskId, result.projectId)
    return createApiResponse(TaskCommentRecordSchema.parse(result.comment))
  })

  app.delete('/:taskId/comments/:commentId', async (request, reply) => {
    const params = parseInput(TaskCommentParamsSchema, request.params, reply, 'params')
    if (!params) return reply
    const { taskId, commentId } = params
    const access = await gate(request, reply, taskId)
    if (!access) return reply
    const result = await deleteTaskComment(prisma, access.actor, { taskId, commentId }, {
      writeBack: createTaskCommentWriteBack(prisma, deps.encryptionKeyRing),
    })
    if ('error' in result) {
      sendTaskActivityError(reply, result)
      return reply
    }
    await publish(access.actor.organizationId, taskId, result.projectId)
    return sendNoContent(reply)
  })
}
