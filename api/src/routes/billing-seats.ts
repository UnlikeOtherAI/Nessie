import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { createApiResponse, parseInput } from '../lib/api.js'
import { getUoaBillingSeats, checkoutUoaBillingSeats } from '../services/uoa-billing-seats.js'
import { billingPresentation, parseBillingLocale, sendBillingError } from './billing-request.js'
import type { RouteDeps } from './types.js'

export const registerBillingSeatRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  app.get('/api/billing/seats', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor) return reply
    const locale = parseBillingLocale(request, reply)
    if (!locale) return reply
    try {
      reply.header('Cache-Control', 'private, no-store')
      return createApiResponse(await getUoaBillingSeats(deps.prisma, actor, billingPresentation(locale)))
    } catch (error) {
      const response = sendBillingError(reply, error)
      if (response) return response
      throw error
    }
  })
  const checkoutBody = z.object({ offerId: z.string().min(1).max(256),
    termsVersion: z.literal('company-standard-seat-v1'), accepted: z.literal(true) }).strict()
  app.post('/api/billing/seats/checkout', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor) return reply
    const locale = parseBillingLocale(request, reply)
    if (!locale) return reply
    const body = parseInput(checkoutBody, request.body, reply)
    if (!body) return reply
    try {
      reply.header('Cache-Control', 'private, no-store')
      return createApiResponse(await checkoutUoaBillingSeats(deps.prisma, actor, body, billingPresentation(locale)))
    } catch (error) {
      const response = sendBillingError(reply, error)
      if (response) return response
      throw error
    }
  })
}
