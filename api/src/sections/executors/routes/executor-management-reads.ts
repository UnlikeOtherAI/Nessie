import type { FastifyInstance } from 'fastify'
import {
  ExecutorAgentAccessListQuerySchema, ExecutorAgentAccessRecordSchema, ExecutorAttentionSummarySchema,
} from '@nessie/schemas'
import { z } from 'zod'

import { NonEmptyStringSchema } from '../../../platform/contracts.js'
import { createApiResponse, parseRequest } from '../../../platform/http.js'
import type { ExecutorsSectionDeps } from '../deps.js'
import { getExecutorAttentionSummary, listExecutorAgentAccess } from '../services/executor-management-reads.js'
import { sendExecutorError } from './executor-route-errors.js'

const ExecutorParamsSchema = z.object({ executorId: NonEmptyStringSchema })

export const registerExecutorManagementReadRoutes = (
  app: FastifyInstance,
  deps: ExecutorsSectionDeps,
): void => {
  app.get('/attention', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return reply
    const summary = await getExecutorAttentionSummary(deps.prisma, actor)
    return createApiResponse(ExecutorAttentionSummarySchema.parse(summary))
  })
  for (const kind of ['agents', 'agent-candidates'] as const) {
    app.get(`/:executorId/${kind}`, async (request, reply) => {
      const actor = deps.requireActorContext(request, reply)
      if (!actor || !deps.requireUserActor(actor, reply)) return reply
      const parsed = parseRequest(
        { params: ExecutorParamsSchema, query: ExecutorAgentAccessListQuerySchema },
        request,
        reply,
      )
      if (!parsed) return reply
      try {
        const page = await listExecutorAgentAccess(
          deps.prisma,
          actor,
          parsed.params.executorId,
          parsed.query,
          kind === 'agent-candidates',
        )
        return createApiResponse(ExecutorAgentAccessRecordSchema.array().parse(page.data), page.meta)
      } catch (error) {
        if (sendExecutorError(reply, error)) return reply
        throw error
      }
    })
  }
}
