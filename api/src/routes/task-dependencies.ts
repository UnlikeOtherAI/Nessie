import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { z } from 'zod'
import { AddTaskDependenciesBodySchema, TaskDependenciesRecordSchema } from '@nessie/schemas'
import {
  changeTaskDependencies, projectOwningTeamId, publishTaskActivity, type TaskDependencyChange,
} from '@nessie/team-admin'

import { createApiResponse, parseInput } from '../lib/api.js'
import { getTask, readTaskDependenciesFor, taskViewerOf } from '../services/tasks.js'
import { createTaskActivityGate, sendTaskActivityError } from './task-activity-gate.js'
import type { RouteDeps } from './types.js'

const Params = z.object({ taskId: z.string().uuid() })
const RemoveParams = Params.extend({ dependsOnTaskId: z.string().uuid() })

/**
 * What a ticket waits for (docs/standards/ticket-numbers-and-dependencies.md →
 * "Dependencies"): one read, a batch added whole or not at all, one removed.
 * Every answer is both sides of the ticket as this person may read them, so a
 * dialog shows a change without asking again.
 */
export const registerTaskDependencyRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  const gate = createTaskActivityGate(deps)
  type Access = NonNullable<Awaited<ReturnType<typeof gate>>>

  const answer = async ({ actorContext }: Access, taskId: string) =>
    createApiResponse(TaskDependenciesRecordSchema.parse({
      taskId,
      ...await readTaskDependenciesFor(deps.prisma, taskId, taskViewerOf(actorContext),
        await deps.taskVisibilityFor(actorContext, taskId)),
    }))

  const change = async (request: FastifyRequest, reply: FastifyReply, input: TaskDependencyChange) => {
    const access = await gate(request, reply, input.taskId)
    if (!access) return reply
    const { actorContext, actor } = access
    const visibility = await deps.taskVisibilityFor(actorContext, input.taskId)
    const outcome = await changeTaskDependencies(deps.prisma, actor, input, {
      readable: async (id) => Boolean(await getTask(deps.prisma, id, actorContext.tenant.organizationId, visibility,
        actorContext.actor.actorId, actorContext.actionContext.uoaIdentity, deps.personDisplays)),
    })
    if ('error' in outcome) {
      sendTaskActivityError(reply, outcome)
      return reply
    }
    if (outcome.projectId && outcome.added.length + outcome.removed.length > 0) {
      const teamId = await projectOwningTeamId(deps.prisma, outcome.projectId)
      if (teamId) await publishTaskActivity(deps.realtimeHub, {
        organizationId: actor.organizationId, projectId: outcome.projectId, teamId, taskId: input.taskId,
        changes: ['dependencies'],
      })
    }
    return answer(access, input.taskId)
  }

  app.get('/api/v1/tasks/:taskId/dependencies', async (request, reply) => {
    const params = parseInput(Params, request.params, reply)
    if (!params) return reply
    const access = await gate(request, reply, params.taskId)
    if (!access) return reply
    return answer(access, params.taskId)
  })

  app.post('/api/v1/tasks/:taskId/dependencies', async (request, reply) => {
    const params = parseInput(Params, request.params, reply)
    const body = params && parseInput(AddTaskDependenciesBodySchema, request.body, reply)
    if (!params || !body) return reply
    return change(request, reply, { taskId: params.taskId, add: body.dependsOnTaskIds })
  })

  app.delete('/api/v1/tasks/:taskId/dependencies/:dependsOnTaskId', async (request, reply) => {
    const params = parseInput(RemoveParams, request.params, reply)
    if (!params) return reply
    return change(request, reply, { taskId: params.taskId, remove: [params.dependsOnTaskId] })
  })
}
