import { routeParams } from '../lib/request-input.js'
import type { FastifyInstance } from 'fastify'
import { GroupTaskBodySchema, GroupTaskResultSchema, ReorderEpicColumnBodySchema, ReorderEpicColumnResultSchema } from '@nessie/schemas'
import { groupProjectTask, publishTaskActivity, reorderEpicInColumn } from '@nessie/team-admin'

import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { getTask } from '../services/tasks.js'
import { createTaskActivityGate, sendTaskActivityError } from './task-activity-gate.js'
import type { RouteDeps } from './types.js'

/** A board gesture uses exactly the ticket activity entitlement and disclosure gate. */
export const registerTaskGroupingRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  const gate = createTaskActivityGate(deps)
  app.post('/api/v1/tasks/:taskId/epic-column-order', async (request, reply) => {
    const { taskId } = routeParams(request.params, 'taskId')
    const body = parseInput(ReorderEpicColumnBodySchema, request.body, reply)
    if (!body) return reply
    const access = await gate(request, reply, taskId)
    if (!access) return reply
    const { actor, actorContext } = access
    const visibility = await deps.taskVisibilityFor(actorContext, taskId)
    const result = await reorderEpicInColumn(deps.prisma, actor, { ...body, taskId }, {
      isReadable: async (id) => Boolean(await getTask(deps.prisma, id, actor.organizationId, visibility,
        actorContext.actor.actorId, actorContext.actionContext.uoaIdentity, deps.personDisplays)),
    })
    if ('error' in result) {
      if (sendTaskActivityError(reply, result)) return reply
      sendApiError(reply, 409, result.error, 'The epic projection or its neighbor changed. Try again.')
      return reply
    }
    await publishTaskActivity(deps.realtimeHub, {
      organizationId: actor.organizationId, projectId: result.projectId, taskId, teamId: actor.teamId, changes: ['grouping'],
    })
    return createApiResponse(ReorderEpicColumnResultSchema.parse(result))
  })
  app.post('/api/v1/tasks/:taskId/group', async (request, reply) => {
    const { taskId } = routeParams(request.params, 'taskId')
    const body = parseInput(GroupTaskBodySchema, request.body, reply)
    if (!body) return reply
    const access = await gate(request, reply, taskId)
    if (!access) return reply
    const { actor, actorContext } = access
    const visibility = await deps.taskVisibilityFor(actorContext, taskId)
    const result = await groupProjectTask(deps.prisma, actor, { ...body, taskId }, {
      isReadable: async (id) => Boolean(await getTask(
        deps.prisma, id, actor.organizationId, visibility, actorContext.actor.actorId,
        actorContext.actionContext.uoaIdentity, deps.personDisplays,
      )),
    })
    if ('error' in result) {
      if (sendTaskActivityError(reply, result)) return reply
      const messages = {
        BOARD_ARCHIVED: 'This board is archived.',
        EPIC_TYPE_REQUIRED: 'Add an epic type in board settings before grouping tickets.',
        GROUP_CHANGED: 'The group changed while you were moving the ticket. Try again.',
        SIBLING_NOT_FOUND: 'The neighboring ticket is no longer in this group. Try again.',
      }
      sendApiError(reply, 409, result.error, messages[result.error as keyof typeof messages] ?? 'Ticket grouping refused.')
      return reply
    }
    for (const id of new Set([result.taskId, result.parentTaskId, result.previousParentTaskId].filter(Boolean))) {
      await publishTaskActivity(deps.realtimeHub, {
        organizationId: actor.organizationId, projectId: result.projectId, taskId: id as string, teamId: actor.teamId,
        changes: ['grouping'],
      })
    }
    return createApiResponse(GroupTaskResultSchema.parse(result))
  })
}
