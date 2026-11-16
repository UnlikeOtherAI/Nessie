import type { AuthorizedActionContext } from '@nessie/schemas'
import type { UoaOrgMeRequestScope } from '@nessie/runtime'
import { getUoaBillingAccess } from '../services/uoa-billing-access.js'
import type { FastifyInstance } from 'fastify'
import { createApiResponse, parseInput } from '../lib/api.js'
import { getUoaBillingOrganisationCapabilities, getUoaBillingOrganisationOverview } from '../services/uoa-billing-organisation.js'
import { UoaBillingError, type UoaBillingClientDeps } from '../services/uoa-billing-client.js'
import { billingPresentation, sendBillingError } from './billing-request.js'
import { StatementQuerySchema } from './billing-request-schemas.js'
import type { RouteDeps } from './types.js'
import { getUoaBillingTeamOverview } from '../services/uoa-billing-authority.js'
import { reconcileUoaBillingAttentionAlerts, reserveUoaBillingAttentionGeneration } from '../services/uoa-billing-alerts.js'

export const registerBillingOrganisationRoutes = (
  app: FastifyInstance, deps: RouteDeps, upstream: UoaBillingClientDeps = {},
) => {
  const readOverview = async (actor: Parameters<typeof getUoaBillingAccess>[1],
    query: ReturnType<typeof StatementQuerySchema.parse>, request: Parameters<import('./shell-read.js').ShellRead>[0]) => {
      const presentation = { ...upstream, ...billingPresentation(query.locale, deps.uoaAssuranceResolver) }
      const admission = await getUoaBillingOrganisationCapabilities(deps.prisma, actor, presentation)
      if (!admission.capabilities.can_manage_billing || !admission.capabilities.can_view_billing) {
        throw new UoaBillingError('UOA_BILLING_FORBIDDEN', 'Only organisation owners and admins can view billing.', 403)
      }
      let generation: bigint | undefined
      try { generation = await reserveUoaBillingAttentionGeneration(deps.prisma, actor) }
      catch { request.log.warn('Organisation billing notification ordering unavailable') }
      const source = await getUoaBillingOrganisationOverview(deps.prisma, actor, query.month,
        presentation)
      if (source.sections.attention?.state === 'confirmed' && generation !== undefined) {
        try {
          await reconcileUoaBillingAttentionAlerts(deps.prisma, actor, source.sections.attention.data,
            generation, source.financial_scope)
        } catch { request.log.warn('Organisation billing notifications could not be reconciled') }
      }
      return source
  }
  app.get('/api/billing/access', { config: { sessionAuthority: 'billing' } }, async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor) return reply
    try {
      reply.header('Cache-Control', 'private, no-store')
      return createApiResponse(await readBillingAccess(deps, { actor }, upstream))
    } catch (error) {
      const response = sendBillingError(reply, error)
      if (response) return response
      throw error
    }
  })
  app.get('/api/billing/team-overview', async (request, reply) => {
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
  app.get('/api/billing/overview', { config: { sessionAuthority: 'billing' } }, async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor) return reply
    const query = parseInput(StatementQuerySchema, request.query, reply, 'query')
    if (!query) return reply
    try {
      reply.header('Cache-Control', 'private, no-store')
      return createApiResponse(await readOverview(actor, query, request))
    } catch (error) {
      const response = sendBillingError(reply, error)
      if (response) return response
      throw error
    }
  })
  return { refreshBillingAttention: async (request: Parameters<import('./shell-read.js').ShellRead>[0],
    actor: Parameters<typeof getUoaBillingAccess>[1]) => readOverview(actor, StatementQuerySchema.parse(request.query ?? {}), request) }
}

export const readBillingAccess = (deps: Pick<RouteDeps, 'prisma' | 'uoaAssuranceResolver'>,
  input: { actor: AuthorizedActionContext; uoaReadScope?: UoaOrgMeRequestScope }, upstream: UoaBillingClientDeps = {},
) => getUoaBillingAccess(deps.prisma, input.actor, { ...upstream, assuranceResolver: deps.uoaAssuranceResolver })
