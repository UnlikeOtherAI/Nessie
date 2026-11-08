import type { FastifyInstance } from 'fastify'
import { createApiResponse, parseInput } from '../lib/api.js'
import { getUoaBillingOrganisationOverview } from '../services/uoa-billing-organisation.js'
import { billingPresentation, sendBillingError } from './billing-request.js'
import { StatementQuerySchema } from './billing-request-schemas.js'
import type { RouteDeps } from './types.js'

export const registerBillingOrganisationRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  app.get('/api/billing/overview', { config: { sessionAuthority: 'billing' } }, async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor) return reply
    const query = parseInput(StatementQuerySchema, request.query, reply, 'query')
    if (!query) return reply
    try {
      reply.header('Cache-Control', 'private, no-store')
      return createApiResponse(await getUoaBillingOrganisationOverview(deps.prisma, actor, query.month,
        billingPresentation(query.locale, deps.uoaAssuranceResolver)))
    } catch (error) {
      const response = sendBillingError(reply, error)
      if (response) return response
      throw error
    }
  })
}
