import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { createApiResponse, parseInput } from '../lib/api.js'
import { getUoaBillingRegion, setUoaBillingRegion } from '../services/uoa-billing-region.js'
import { sendBillingError } from './billing-request.js'
import type { RouteDeps } from './types.js'

const RegionBodySchema = z.object({ region: z.enum(['UK', 'US', 'EUROPE']) }).strict()

/**
 * The organisation's billing region (docs/standards/customer-billing.md, "Billing region"): UOA's view relayed
 * as it is, and its once-only choice relayed to UOA, which decides who may make it.
 */
export const registerBillingRegionRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  const { prisma, requireActorContext } = deps
  app.get('/api/v1/billing-platform/billing/region', { config: { sessionAuthority: 'billing' } }, async (request, reply) => {
    const actor = requireActorContext(request, reply)
    if (!actor) return reply
    try {
      reply.header('Cache-Control', 'private, no-store')
      return createApiResponse(await getUoaBillingRegion(prisma, actor,
        { assuranceResolver: deps.uoaAssuranceResolver }))
    } catch (error) {
      const response = sendBillingError(reply, error)
      if (response) return response
      throw error
    }
  })
  app.post('/api/v1/billing-platform/billing/region', { config: { sessionAuthority: 'billing' } }, async (request, reply) => {
    const actor = requireActorContext(request, reply)
    if (!actor) return reply
    const body = parseInput(RegionBodySchema, request.body, reply)
    if (!body) return reply
    try {
      reply.header('Cache-Control', 'private, no-store')
      return createApiResponse(await setUoaBillingRegion(prisma, actor, body.region,
        { assuranceResolver: deps.uoaAssuranceResolver }))
    } catch (error) {
      const response = sendBillingError(reply, error)
      if (response) return response
      throw error
    }
  })
}
