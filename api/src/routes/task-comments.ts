import { routeParams } from '../lib/request-input.js'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'

import {
  CreateTaskCommentBodySchema,
  type TaskActivityChanges,
  TaskCommentListSchema,
  TaskCommentRecordSchema,
  UpdateTaskCommentBodySchema,
} from '@nessie/schemas'
import { projectTicketComments, projectOwningTeamId, publishTaskActivity } from '@nessie/team-admin'

import { ticketDisplayViewer } from '../services/ticket-display-viewer.js'
import { createApiResponse, parseInput } from '../lib/api.js'
import {
  createTaskComment,
  createTaskCommentWriteBack,
  deleteTaskComment,
  listTaskComments,
  updateTaskComment,
} from '../services/task-comments.js'
import { createTaskActivityGate, sendTaskActivityError } from './task-activity-gate.js'
import type { RouteDeps } from './types.js'

const ListQuerySchema = z.object({
  cursor: z.string().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
})

/**
 * A ticket's comments. Reading and adding are anyone who can read the task;
 * editing and deleting are the author's alone — decided by the shared
 * functions, which the MCP tools and the worker's ticket tools call too.
 */
export const registerTaskCommentRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  const { prisma, realtimeHub } = deps
  const gate = createTaskActivityGate(deps)
  const display = (access: NonNullable<Awaited<ReturnType<typeof gate>>>) =>
    ticketDisplayViewer(prisma, access.actorContext, deps.personDisplays)

  // The ticket's own team: the gate admitted it inside the caller's team.
  const publish = async (
    organizationId: string, taskId: string, projectId: string | null, changes: TaskActivityChanges,
  ) => {
    const teamId = projectId ? await projectOwningTeamId(prisma, projectId) : null
    if (teamId) await publishTaskActivity(realtimeHub, { organizationId, taskId, projectId, teamId, changes })
  }

  app.get('/api/v1/tasks/:taskId/comments', { config: { guest: true } }, async (request, reply) => {
    const { taskId } = routeParams(request.params, 'taskId')
    const query = parseInput(ListQuerySchema, request.query ?? {}, reply, 'query')
    if (!query) return reply
    const access = await gate(request, reply, taskId)
    if (!access) return reply
    const result = await listTaskComments(prisma, access.actor, { taskId, ...query })
    if ('error' in result) {
      sendTaskActivityError(reply, result)
      return reply
    }
    return createApiResponse(TaskCommentListSchema.parse({ ...result, comments:
      await projectTicketComments(prisma, result.comments, display(access)) }))
  })

  app.post('/api/v1/tasks/:taskId/comments', { config: { guest: true } }, async (request, reply) => {
    const { taskId } = routeParams(request.params, 'taskId')
    const body = parseInput(CreateTaskCommentBodySchema, request.body, reply)
    if (!body) return reply
    const access = await gate(request, reply, taskId)
    if (!access) return reply
    const result = await createTaskComment(prisma, access.actor, { taskId, ...body }, {
      requesterContext: access.actorContext,
      writeBack: createTaskCommentWriteBack(prisma, deps.encryptionKeyRing, deps.humanAuthority),
    })
    if ('error' in result) {
      sendTaskActivityError(reply, result)
      return reply
    }
    // Files linked with the comment are counted on the card too.
    await publish(access.actor.organizationId, taskId, result.projectId,
      body.attachmentIds?.length ? ['comments', 'files'] : ['comments'])
    return reply.code(201).send(createApiResponse(TaskCommentRecordSchema.parse(
      (await projectTicketComments(prisma, [result.comment], display(access)))[0])))
  })

  app.patch('/api/v1/tasks/:taskId/comments/:commentId', { config: { guest: true } }, async (request, reply) => {
    const { taskId, commentId } = routeParams(request.params, 'taskId', 'commentId')
    const body = parseInput(UpdateTaskCommentBodySchema, request.body, reply)
    if (!body) return reply
    const access = await gate(request, reply, taskId)
    if (!access) return reply
    const result = await updateTaskComment(prisma, access.actor, { taskId, commentId, body: body.body }, {
      writeBack: createTaskCommentWriteBack(prisma, deps.encryptionKeyRing, deps.humanAuthority),
    })
    if ('error' in result) {
      sendTaskActivityError(reply, result)
      return reply
    }
    await publish(access.actor.organizationId, taskId, result.projectId, ['comments'])
    return createApiResponse(TaskCommentRecordSchema.parse(
      (await projectTicketComments(prisma, [result.comment], display(access)))[0]))
  })

  app.delete('/api/v1/tasks/:taskId/comments/:commentId', { config: { guest: true } }, async (request, reply) => {
    const { taskId, commentId } = routeParams(request.params, 'taskId', 'commentId')
    const access = await gate(request, reply, taskId)
    if (!access) return reply
    const result = await deleteTaskComment(prisma, access.actor, { taskId, commentId }, {
      writeBack: createTaskCommentWriteBack(prisma, deps.encryptionKeyRing, deps.humanAuthority),
    })
    if ('error' in result) {
      sendTaskActivityError(reply, result)
      return reply
    }
    // A removed comment marks its files too, which the card counts.
    await publish(access.actor.organizationId, taskId, result.projectId, ['comments', 'files'])
    return reply.code(204).send()
  })
}
