import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { CreateTaskChecklistBodySchema, EditTaskChecklistBodySchema, TaskChecklistRecordSchema } from '@nessie/schemas'
import { getTaskChecklist, projectOwningTeamId, publishTaskActivity, writeTaskChecklist } from '@nessie/team-admin'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { createTaskActivityGate } from './task-activity-gate.js'
import type { RouteDeps } from './types.js'

const Params = z.object({ taskId: z.string().uuid() })
const ERRORS: Record<string, string> = {
  NOT_FOUND: 'Task not found', CHECKLIST_NOT_FOUND: 'Checklist not found',
  CHECKLIST_EXISTS: 'This task already has a checklist', CHECKLIST_STEP_NOT_FOUND: 'Checklist step not found',
  CHECKLIST_ORDER_INVALID: 'Name every checklist step once', CHECKLIST_LIMIT: 'A checklist may have at most 200 steps',
}
export const registerTaskChecklistRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  const gate = createTaskActivityGate(deps)
  app.get('/api/v1/tasks/:taskId/checklist', { config: { guest: true } }, async (request, reply) => {
    const params = parseInput(Params, request.params, reply)
    if (!params) return reply
    const access = await gate(request, reply, params.taskId)
    if (!access) return reply
    const outcome = await getTaskChecklist(deps.prisma, access.actor, params.taskId)
    if ('error' in outcome) return sendApiError(reply, 404, outcome.error, ERRORS[outcome.error]!)
    return createApiResponse(TaskChecklistRecordSchema.nullable().parse(outcome.checklist))
  })
  for (const method of ['POST', 'PATCH'] as const) {
    app.route({ method, url: '/api/v1/tasks/:taskId/checklist', handler: async (request, reply) => {
      const params = parseInput(Params, request.params, reply)
      const body = method === 'POST' ? parseInput(CreateTaskChecklistBodySchema, request.body, reply)
        : parseInput(EditTaskChecklistBodySchema, request.body, reply)
      if (!params || !body) return reply
      const access = await gate(request, reply, params.taskId)
      if (!access) return reply
      const change = 'action' in body ? body : { action: 'create' as const, ...body }
      const outcome = await writeTaskChecklist(deps.prisma, access.actor, { taskId: params.taskId, change })
      if ('error' in outcome) {
        const status = outcome.error === 'CHECKLIST_EXISTS' ? 409
          : outcome.error === 'CHECKLIST_ORDER_INVALID' || outcome.error === 'CHECKLIST_LIMIT' ? 400 : 404
        return sendApiError(reply, status, outcome.error, ERRORS[outcome.error]!)
      }
      const teamId = outcome.projectId ? await projectOwningTeamId(deps.prisma, outcome.projectId) : null
      if (teamId) await publishTaskActivity(deps.realtimeHub, {
        organizationId: access.actor.organizationId, projectId: outcome.projectId!, teamId, taskId: params.taskId,
        changes: ['checklist'],
      })
      return reply.code(method === 'POST' ? 201 : 200).send(
        createApiResponse(TaskChecklistRecordSchema.nullable().parse(outcome.checklist)),
      )
    } })
  }
}
