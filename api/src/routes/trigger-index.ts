import { scalarQuery } from '../lib/request-input.js'
import { listScheduledTriggers } from '../services/trigger-crud.js'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { AgentTriggerRecordSchema, PaginationParamsSchema } from '@nessie/schemas'
import { listTriggerIndex, listOrganizationTriggers } from '../services/trigger-index.js'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { EmailTriggerSetupError } from '@nessie/team-admin'
import { selectedTeamIdOf } from '@nessie/db'
import type { RouteDeps } from './types.js'

export const registerTriggerIndexRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  const { prisma, requireActorContext, requireOrgAdmin } = deps
  app.get('/api/v1/workflows/triggers', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }

    if (!requireOrgAdmin(actorContext, reply)) {
      return reply
    }

    const query = parseInput(PaginationParamsSchema.extend({
      index: z.enum(['1']).optional(),
      status: z.enum(['all', 'active', 'paused', 'error', 'needs_reauthorization', 'done']).optional(),
      type: z.enum(['all', 'manual', 'scheduled', 'interval', 'webhook', 'event',
        'ticket_changed', 'document_changed']).optional(),
      agent: z.string().uuid().optional(), project: z.string().uuid().optional(),
      search: z.string().max(200).optional(),
    }), request.query, reply)
    if (!query) return reply
    reply.header('Cache-Control', 'private, no-store')
    try {
      if (query.index) {
        const page = await listTriggerIndex(prisma, {
          organizationId: actorContext.tenant.organizationId, userId: actorContext.actor.actorId,
          teamId: selectedTeamIdOf(actorContext.tenant),
        }, query, actorContext)
        return createApiResponse(AgentTriggerRecordSchema.array().parse(page.data), page.meta)
      }
      const triggers = await listOrganizationTriggers(
        prisma,
        actorContext.tenant.organizationId,
        actorContext.actor.actorId,
        selectedTeamIdOf(actorContext.tenant),
        actorContext,
      )
      return createApiResponse(AgentTriggerRecordSchema.array().parse(triggers))
    } catch (error) {
      if (!(error instanceof EmailTriggerSetupError)) throw error
      return sendApiError(reply, error.status, error.code, error.message)
    }
  })
  app.get('/api/v1/workflows/triggers/scheduled', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }

    if (!requireOrgAdmin(actorContext, reply)) {
      return reply
    }

    const rawLimit = scalarQuery.parse(request.query).limit
    const parsedLimit = rawLimit === undefined ? 50 : Number.parseInt(rawLimit, 10)
    if (Number.isNaN(parsedLimit)) {
      sendApiError(reply, 400, 'INVALID_LIMIT', 'limit must be an integer')
      return reply
    }

    const triggers = await listScheduledTriggers(prisma, {
      organizationId: actorContext.tenant.organizationId,
      limit: Math.min(Math.max(parsedLimit, 1), 200),
      teamId: selectedTeamIdOf(actorContext.tenant),
      userId: actorContext.actor.actorId,
    })
    return createApiResponse(AgentTriggerRecordSchema.array().parse(triggers))
  })


}
