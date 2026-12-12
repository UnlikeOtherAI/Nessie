import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { SystemToolFeedbackListSchema, SystemToolFeedbackQuerySchema } from '@nessie/schemas'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { listSystemToolFeedback, readSystemToolFeedback } from '../services/system-tool-feedback.js'
import type { RouteDeps } from './types.js'

export const registerSystemToolFeedbackRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  app.get('/api/v1/billing-platform/ops/tool-feedback', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !(await deps.requireSuperAdmin(actor, reply))) return reply
    const query = parseInput(SystemToolFeedbackQuerySchema, request.query ?? {}, reply, 'query')
    if (!query) return reply
    return createApiResponse(SystemToolFeedbackListSchema.parse(
      await listSystemToolFeedback(deps.prisma, deps.sharedModelClient, actor, query),
    ))
  })
  app.get('/api/v1/billing-platform/ops/tool-feedback/:id', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !(await deps.requireSuperAdmin(actor, reply))) return reply
    const params = parseInput(z.object({ id: z.string().uuid() }).strict(), request.params, reply, 'params')
    if (!params) return reply
    const report = await readSystemToolFeedback(deps.prisma, params.id)
    if (!report) return sendApiError(reply, 404, 'TOOL_FEEDBACK_NOT_FOUND', 'Feedback report not found')
    return createApiResponse(report)
  })
}
