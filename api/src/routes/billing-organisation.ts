import type { FastifyInstance } from 'fastify'
import { createApiResponse, parseInput } from '../lib/api.js'
import { getUoaBillingOrganisationOverview } from '../services/uoa-billing-organisation.js'
import { billingPresentation, sendBillingError } from './billing-request.js'
import { StatementQuerySchema } from './billing-request-schemas.js'
import type { RouteDeps } from './types.js'
import { reconcileUoaBillingAttentionAlerts, reserveUoaBillingAttentionGeneration } from '../services/uoa-billing-alerts.js'

export const registerBillingOrganisationRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  app.get('/api/billing/overview', { config: { sessionAuthority: 'billing' } }, async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor) return reply
    const query = parseInput(StatementQuerySchema, request.query, reply, 'query')
    if (!query) return reply
    try {
      reply.header('Cache-Control', 'private, no-store')
      let generation: bigint | undefined
      try { generation = await reserveUoaBillingAttentionGeneration(deps.prisma, actor) }
      catch { request.log.warn('Organisation billing notification ordering unavailable') }
      const source = await getUoaBillingOrganisationOverview(deps.prisma, actor, query.month,
        billingPresentation(query.locale, deps.uoaAssuranceResolver))
      if (source.sections.attention?.state === 'confirmed' && generation !== undefined) {
        try {
          await reconcileUoaBillingAttentionAlerts(deps.prisma, actor, source.sections.attention.data,
            generation, source.financial_scope)
        } catch { request.log.warn('Organisation billing notifications could not be reconciled') }
      }
      return createApiResponse(source)
    } catch (error) {
      const response = sendBillingError(reply, error)
      if (response) return response
      throw error
    }
  })
}
