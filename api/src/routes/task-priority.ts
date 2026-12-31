import { routeParams } from '../lib/request-input.js'
import type { FastifyInstance } from 'fastify'
import { selectedTeamIdOf } from '@nessie/db'
import { isAdminActor, TaskIdSchema, type AuthorizedActionContext } from '@nessie/schemas'
import { publishTaskUpdated, setTicketPriority, taskTeamScope } from '@nessie/team-admin'
import { SetTaskPriorityBodySchema } from '../contracts/tasks-board.js'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { taskEventOriginFor } from '../lib/task-event-origin.js'
import { getTask } from '../services/tasks.js'
import type { RouteDeps } from './types.js'

export const triageViewer = (actor: AuthorizedActionContext) => ({
  organizationId: actor.tenant.organizationId, teamId: selectedTeamIdOf(actor.tenant),
  userId: actor.actor.actorId, isOrganizationAdmin: isAdminActor(actor),
})

export function registerTaskPriorityRoute(
  app: FastifyInstance,
  deps: RouteDeps,
) {
  const { prisma, requireActorContext, requireUserActor, taskVisibilityFor } = deps
  app.post('/api/v1/tasks/:taskId/priority', async (request, reply) => {
    const actor = requireActorContext(request, reply)
    if (!actor || !requireUserActor(actor, reply)) return reply
    const taskId = parseInput(TaskIdSchema, routeParams(request.params, 'taskId').taskId, reply, 'taskId')
    const body = taskId && parseInput(SetTaskPriorityBodySchema, request.body, reply)
    if (!taskId || !body) return reply
    const task = await getTask(prisma, taskId, actor.tenant.organizationId, await taskVisibilityFor(actor, taskId),
      actor.actor.actorId, actor.actionContext.uoaIdentity, deps.personDisplays)
    if (!task) return sendApiError(reply, 404, 'NOT_FOUND', 'Task not found')
    const result = await setTicketPriority(prisma, triageViewer(actor), task, body, taskEventOriginFor(request))
    if (result === 'forbidden') return sendApiError(reply, 403, 'TASK_READ_ONLY', 'You cannot change this priority.')
    if (result === 'stale') return sendApiError(reply, 409, 'TASK_REVISION_CHANGED', 'Read the current ticket before saving.')
    // The change is saved and its queued notification reaches every open board
    // (`TICKET_PRIORITY_NOTIFY_TOPIC`); this one only gets there sooner.
    try {
      await publishTaskUpdated(deps.realtimeHub, [await taskTeamScope(prisma, {
        organizationId: actor.tenant.organizationId,
        taskId,
        fallbackTeamId: selectedTeamIdOf(actor.tenant),
      })], taskId, task.status)
    } catch (error) {
      request.log.warn({ err: error, taskId }, 'ticket priority saved; its immediate update was not sent')
    }
    return createApiResponse({ id: taskId, priority: body.priority, updatedAt: result.updatedAt })
  })
}
