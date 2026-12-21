import { getUoaBillingAccess } from '../services/uoa-billing-access.js'
import type { FastifyInstance } from 'fastify'
import { createApiResponse, parseInput } from '../lib/api.js'
import {
  loadUoaBillingOrganisationCapabilities, loadUoaBillingOrganisationOverview,
} from '../services/uoa-billing-organisation.js'
import {
  createUoaOrganisationBillingClient, UoaBillingError, type UoaBillingClientDeps,
} from '../services/uoa-billing-client.js'
import { billingPresentation, sendBillingError } from './billing-request.js'
import { StatementQuerySchema } from './billing-request-schemas.js'
import type { RouteDeps } from './types.js'
import { getUoaBillingTeamOverview } from '../services/uoa-billing-authority.js'
import { reconcileUoaBillingAttentionAlerts, reserveUoaBillingAttentionGeneration } from '../services/uoa-billing-alerts.js'

export const registerBillingOrganisationRoutes = (
  app: FastifyInstance, deps: RouteDeps, upstream: UoaBillingClientDeps = {},
): void => {
  app.get('/api/v1/billing-platform/billing/access', { config: { sessionAuthority: 'billing' } }, async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor) return reply
    try {
      reply.header('Cache-Control', 'private, no-store')
      return createApiResponse(await getUoaBillingAccess(deps.prisma, actor,
        { ...upstream, assuranceResolver: deps.uoaAssuranceResolver }))
    } catch (error) {
      const response = sendBillingError(reply, error)
      if (response) return response
      throw error
    }
  })
  app.get('/api/v1/billing-platform/billing/team-overview', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor) return reply
    const query = parseInput(StatementQuerySchema, request.query, reply, 'query')
    if (!query) return reply
    try {
      reply.header('Cache-Control', 'private, no-store')
      return createApiResponse(await getUoaBillingTeamOverview(deps.prisma, actor, query.month,
        { ...upstream, ...billingPresentation(query.locale, deps.uoaAssuranceResolver) }))
    } catch (error) {
      const response = sendBillingError(reply, error)
      if (response) return response
      throw error
    }
  })
  app.get('/api/v1/billing-platform/billing/overview', { config: { sessionAuthority: 'billing' } }, async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor) return reply
    const query = parseInput(StatementQuerySchema, request.query, reply, 'query')
    if (!query) return reply
    try {
      reply.header('Cache-Control', 'private, no-store')
      const presentation = { ...upstream, ...billingPresentation(query.locale, deps.uoaAssuranceResolver) }
      const client = await createUoaOrganisationBillingClient(deps.prisma, actor, presentation)
      const admission = await loadUoaBillingOrganisationCapabilities(client)
      if (!admission.capabilities.can_manage_billing || !admission.capabilities.can_view_billing) {
        throw new UoaBillingError('UOA_BILLING_FORBIDDEN', 'Only organisation owners and admins can view billing.', 403)
      }
      let generation: bigint | undefined
      try { generation = await reserveUoaBillingAttentionGeneration(deps.prisma, actor) }
      catch { request.log.warn('Organisation billing notification ordering unavailable') }
      const source = await loadUoaBillingOrganisationOverview(client, query.month)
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
