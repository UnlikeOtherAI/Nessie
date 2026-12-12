import type { FastifyInstance } from 'fastify'
import { z } from 'zod'

import {
  LinkTaskAttachmentsBodySchema,
  RemoveTaskAttachmentBodySchema,
  TaskAttachmentListSchema,
  TaskAttachmentRecordSchema,
} from '@nessie/schemas'
import { publishTaskActivity } from '@nessie/team-admin'

import { createApiResponse, parseInput } from '../../../platform/http.js'
import type { TasksSectionDeps } from '../deps.js'
import {
  linkTaskAttachments,
  listTaskAttachments,
  removeTaskAttachment,
} from '../services/task-attachments.js'
import { createTaskActivityGate, sendTaskActivityError } from './task-activity-gate.js'

const TaskIdParamsSchema = z.object({ taskId: z.string().min(1) })
const TaskAttachmentParamsSchema = z.object({
  taskId: z.string().min(1),
  attachmentId: z.string().min(1),
})

/**
 * A ticket's files. Bytes only ever arrive through `POST /api/v1/knowledge/uploads`; these
 * routes list, link and remove. Anyone who can see the ticket may remove a
 * file; removal is a mark (who, when, why) and the bytes stay downloadable,
 * so the answer is the updated record rather than a bare 204.
 */
export const registerTaskAttachmentRoutes = (
  app: FastifyInstance,
  deps: Pick<
    TasksSectionDeps,
    'listAccessibleProjectIds' | 'prisma' | 'realtimeHub' | 'requireActorContext' | 'requireUserActor'
  >,
): void => {
  const { prisma, realtimeHub } = deps
  const gate = createTaskActivityGate(deps)

  app.get('/:taskId/attachments', async (request, reply) => {
    const params = parseInput(TaskIdParamsSchema, request.params, reply, 'params')
    if (!params) return reply
    const { taskId } = params
    const access = await gate(request, reply, taskId)
    if (!access) return reply
    const result = await listTaskAttachments(prisma, access.actor, { taskId })
    if ('error' in result) {
      sendTaskActivityError(reply, result)
      return reply
    }
    return createApiResponse(TaskAttachmentListSchema.parse(result))
  })

  app.post('/:taskId/attachments', async (request, reply) => {
    const params = parseInput(TaskIdParamsSchema, request.params, reply, 'params')
    if (!params) return reply
    const { taskId } = params
    const body = parseInput(LinkTaskAttachmentsBodySchema, request.body, reply)
    if (!body) return reply
    const access = await gate(request, reply, taskId)
    if (!access) return reply
    const result = await linkTaskAttachments(prisma, access.actor, { taskId, attachmentIds: body.attachmentIds })
    if ('error' in result) {
      sendTaskActivityError(reply, result)
      return reply
    }
    if (result.attachments.length > 0) {
      await publishTaskActivity(realtimeHub, {
        organizationId: access.actor.organizationId,
        taskId,
        projectId: result.projectId,
      })
    }
    return createApiResponse(TaskAttachmentListSchema.parse({ attachments: result.attachments }))
  })

  app.delete('/:taskId/attachments/:attachmentId', async (request, reply) => {
    const params = parseInput(TaskAttachmentParamsSchema, request.params, reply, 'params')
    if (!params) return reply
    const { taskId, attachmentId } = params
    // The body is optional: a bare DELETE (no content type) is a removal without a reason.
    const body = parseInput(RemoveTaskAttachmentBodySchema, request.body ?? {}, reply)
    if (!body) return reply
    const access = await gate(request, reply, taskId)
    if (!access) return reply
    const result = await removeTaskAttachment(prisma, access.actor, {
      taskId,
      attachmentId,
      reason: body.reason ?? null,
    })
    if ('error' in result) {
      sendTaskActivityError(reply, result)
      return reply
    }
    await publishTaskActivity(realtimeHub, {
      organizationId: access.actor.organizationId,
      taskId,
      projectId: result.projectId,
    })
    return createApiResponse(TaskAttachmentRecordSchema.parse(result.attachment))
  })
}
