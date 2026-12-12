import { routeParams } from '../lib/request-input.js'
import { ExecutorRecordSchema } from '../contracts/executors.js'
import { z } from 'zod'
import { hydrateExecutorOwners } from './executor-person-displays.js'
import { PaginationParamsSchema, ExecutorListQuerySchema } from '@nessie/schemas'
import { listExecutorsForProject, listVisibleExecutors, listExecutorIndex } from '@nessie/executor-manage'
import type { FastifyInstance } from 'fastify'
import {
  ExecutorAgentAccessListQuerySchema, ExecutorAgentAccessRecordSchema, ExecutorAttentionSummarySchema,
} from '@nessie/schemas'
import { createApiResponse, parseInput } from '../lib/api.js'
import { getExecutorAttentionSummary, listExecutorAgentAccess } from '../services/executor-management-reads.js'
import { sendExecutorError } from './executor-route-errors.js'
import type { RouteDeps } from './types.js'

export const registerExecutorManagementReadRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  const { prisma, requireActorContext } = deps
  app.get('/api/v1/executors', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const query = parseInput(ExecutorListQuerySchema.merge(PaginationParamsSchema).extend({
      index: z.enum(['1']).optional(), ownership: z.enum(['mine', 'shared']).optional(),
    }), request.query, reply)
    if (!query) return reply
    if (query.index) {
      const page = await listExecutorIndex(prisma, actorContext, query)
      return createApiResponse(await hydrateExecutorOwners(deps, actorContext,
        ExecutorRecordSchema.array().parse(page.data)), page.meta)
    }
    const executors = query.projectId ? await listExecutorsForProject(prisma, actorContext, query.projectId)
      : await listVisibleExecutors(prisma, actorContext)
    return createApiResponse(await hydrateExecutorOwners(deps, actorContext,
      ExecutorRecordSchema.array().parse(executors)))
  })

  app.get('/api/v1/executors/attention', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return reply
    const summary = await getExecutorAttentionSummary(deps.prisma, actor)
    return createApiResponse(ExecutorAttentionSummarySchema.parse(summary))
  })
  for (const kind of ['agents', 'agent-candidates'] as const) {
    app.get(`/api/v1/executors/:executorId/${kind}`, async (request, reply) => {
      const actor = deps.requireActorContext(request, reply)
      if (!actor || !deps.requireUserActor(actor, reply)) return reply
      const query = parseInput(ExecutorAgentAccessListQuerySchema, request.query, reply, 'query')
      if (!query) return reply
      try {
        const { executorId } = routeParams(request.params, 'executorId')
        const page = await listExecutorAgentAccess(deps.prisma, actor, executorId, query, kind === 'agent-candidates')
        return createApiResponse(ExecutorAgentAccessRecordSchema.array().parse(page.data), page.meta)
      } catch (error) {
        if (sendExecutorError(reply, error)) return reply
        throw error
      }
    })
  }
}
