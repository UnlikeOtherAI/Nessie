import { routeParams } from '../lib/request-input.js'
import type { FastifyInstance } from 'fastify'
import { TaskIdSchema, type AuthorizedActionContext } from '@nessie/schemas'
import { setTicketPriority } from '@nessie/team-admin'
import { SetTaskPriorityBodySchema } from '../contracts/tasks-board.js'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { projectViewerOf } from '../lib/viewer-scope.js'
import { taskEventOriginFor } from '../lib/task-event-origin.js'
import { getTask } from '../services/tasks.js'
import type { RouteDeps } from './types.js'

/** Who sets a ticket's priority: the caller's project viewer, a guest's projects included. */
export const triageViewer = (actor: AuthorizedActionContext) => projectViewerOf(actor)

export function registerTaskPriorityRoute(
  app: FastifyInstance,
  deps: RouteDeps,
) {
  const { prisma, requireActorContext, requireUserActor, taskVisibilityFor } = deps
  app.post('/api/v1/tasks/:taskId/priority', { config: { guest: true } }, async (request, reply) => {
    const actor = requireActorContext(request, reply)
    if (!actor || !requireUserActor(actor, reply)) return reply
    const taskId = parseInput(TaskIdSchema, routeParams(request.params, 'taskId').taskId, reply, 'taskId')
    const body = taskId && parseInput(SetTaskPriorityBodySchema, request.body, reply)
    if (!taskId || !body) return reply
    const task = await getTask(prisma, taskId, actor.tenant.organizationId, await taskVisibilityFor(actor),
      actor.actor.actorId, actor.actionContext.uoaIdentity, deps.personDisplays)
    if (!task) return sendApiError(reply, 404, 'NOT_FOUND', 'Task not found')
    const result = await setTicketPriority(prisma, triageViewer(actor), task, body, taskEventOriginFor(request))
    if (result === 'forbidden') return sendApiError(reply, 403, 'TASK_READ_ONLY', 'You cannot change this priority.')
    if (result === 'stale') return sendApiError(reply, 409, 'TASK_REVISION_CHANGED', 'Read the current ticket before saving.')
    return createApiResponse({ id: taskId, priority: body.priority, updatedAt: result.updatedAt })
  })
}
