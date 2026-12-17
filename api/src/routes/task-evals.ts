import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { EditTaskEvalsBodySchema, TaskEvalsRecordSchema } from '@nessie/schemas'
import {
  projectOwningTeamId, publishTaskActivity, readTaskEvals, writeTaskEvals, type TaskEvalsError,
} from '@nessie/team-admin'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { createTaskActivityGate } from './task-activity-gate.js'
import type { RouteDeps } from './types.js'

const Params = z.object({ taskId: z.string().uuid() })
const ERRORS: Record<TaskEvalsError['error'], [number, string]> = {
  NOT_FOUND: [404, 'Task not found'],
  EVAL_NOT_FOUND: [404, 'Eval not found'],
  EVAL_ORDER_INVALID: [400, 'Name every eval once'],
  LIVE_EVAL_REOPEN_REQUIRED: [409, 'Reopen this ticket before changing its live Evals.'],
  LIVE_EVAL_PERSON_REQUIRED: [403, 'Change an existing live verification Eval from the ticket in Nessie.'],
  EVAL_LIMIT: [400, 'A ticket may have at most 100 evals'],
}

const refuse = (reply: Parameters<typeof sendApiError>[0], code: TaskEvalsError['error']) =>
  sendApiError(reply, ERRORS[code][0], code, ERRORS[code][1])

/** Ticket evals (docs/standards/ticket-activity.md → "Ticket evals"): one read, one change at a time. */
export const registerTaskEvalRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  const gate = createTaskActivityGate(deps)
  app.get('/api/v1/tasks/:taskId/evals', async (request, reply) => {
    const params = parseInput(Params, request.params, reply)
    if (!params) return reply
    // The gate is the ticket's own read policy, so anyone who may read the
    // ticket (a public project's other members included) reads its evals.
    const access = await gate(request, reply, params.taskId)
    if (!access) return reply
    return createApiResponse(TaskEvalsRecordSchema.parse(await readTaskEvals(deps.prisma, params.taskId)))
  })
  app.patch('/api/v1/tasks/:taskId/evals', async (request, reply) => {
    const params = parseInput(Params, request.params, reply)
    const change = parseInput(EditTaskEvalsBodySchema, request.body, reply)
    if (!params || !change) return reply
    const access = await gate(request, reply, params.taskId)
    if (!access) return reply
    const outcome = await writeTaskEvals(deps.prisma, access.actor, { taskId: params.taskId, change })
    if ('error' in outcome) return refuse(reply, outcome.error)
    const teamId = outcome.projectId ? await projectOwningTeamId(deps.prisma, outcome.projectId) : null
    if (teamId) await publishTaskActivity(deps.realtimeHub, {
      organizationId: access.actor.organizationId, projectId: outcome.projectId!, teamId, taskId: params.taskId,
      changes: ['evals'],
    })
    return createApiResponse(TaskEvalsRecordSchema.parse(outcome.evals))
  })
}
