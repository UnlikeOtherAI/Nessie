import type { FastifyInstance } from 'fastify'
import { createApiResponse, parseInput } from '../lib/api.js'
import { createUoaBillingAutoTopUpSetup, createUoaBillingCreditTopUp, disableUoaBillingAutoTopUp,
  recoverUoaBillingAutoTopUp, updateUoaBillingAutoTopUp } from '../services/uoa-billing-funding.js'
import { BillingActionBodySchema, OfferParamsSchema, OptionParamsSchema } from './billing-request-schemas.js'
import { billingPresentation, parseBillingLocale, sendBillingError } from './billing-request.js'
import type { RouteDeps } from './types.js'

export const registerBillingFundingActions = (app: FastifyInstance, deps: RouteDeps): void => {
  const { prisma, requireActorContext } = deps
  app.post('/api/v1/billing-platform/billing/credits/top-ups/:offerId', { config: { sessionAuthority: 'billing' } }, async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const locale = parseBillingLocale(request, reply)
    if (!locale) return reply
    const params = parseInput(OfferParamsSchema, request.params, reply, 'params')
    if (!params) return reply
    const body = parseInput(BillingActionBodySchema, request.body ?? {}, reply)
    if (!body) return reply
    try {
      reply.header('Cache-Control', 'private, no-store')
      return createApiResponse(
        await createUoaBillingCreditTopUp(
          prisma,
          actorContext,
          { ...body, offerId: params.offerId },
          billingPresentation(locale, deps.uoaAssuranceResolver),
        ),
      )
    } catch (error) {
      const response = sendBillingError(reply, error)
      if (response) return response
      throw error
    }
  })

  app.post(
    '/api/v1/billing-platform/billing/credits/auto-top-up/options/:optionId/setup',
    { config: { sessionAuthority: 'billing' } },
    async (request, reply) => {
      const actorContext = requireActorContext(request, reply)
      if (!actorContext) return reply
      const locale = parseBillingLocale(request, reply)
      if (!locale) return reply
      const params = parseInput(OptionParamsSchema, request.params, reply, 'params')
      if (!params) return reply
      const body = parseInput(BillingActionBodySchema, request.body ?? {}, reply)
      if (!body) return reply
      try {
        reply.header('Cache-Control', 'private, no-store')
        return createApiResponse(
          await createUoaBillingAutoTopUpSetup(
            prisma,
            actorContext,
            { ...body, optionId: params.optionId },
            billingPresentation(locale, deps.uoaAssuranceResolver),
          ),
        )
      } catch (error) {
        const response = sendBillingError(reply, error)
        if (response) return response
        throw error
      }
    },
  )

  app.post(
    '/api/v1/billing-platform/billing/credits/auto-top-up/options/:optionId/select',
    { config: { sessionAuthority: 'billing' } },
    async (request, reply) => {
      const actorContext = requireActorContext(request, reply)
      if (!actorContext) return reply
      const locale = parseBillingLocale(request, reply)
      if (!locale) return reply
      const params = parseInput(OptionParamsSchema, request.params, reply, 'params')
      if (!params) return reply
      const body = parseInput(BillingActionBodySchema, request.body ?? {}, reply)
      if (!body) return reply
      try {
        await updateUoaBillingAutoTopUp(
          prisma,
          actorContext,
          { ...body, optionId: params.optionId },
          billingPresentation(locale, deps.uoaAssuranceResolver),
        )
        return reply
          .header('Cache-Control', 'private, no-store')
          .status(204)
          .send()
      } catch (error) {
        const response = sendBillingError(reply, error)
        if (response) return response
        throw error
      }
    },
  )

  app.post('/api/v1/billing-platform/billing/credits/auto-top-up/disable', { config: { sessionAuthority: 'billing' } }, async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const locale = parseBillingLocale(request, reply)
    if (!locale) return reply
    const body = parseInput(BillingActionBodySchema, request.body ?? {}, reply)
    if (!body) return reply
    try {
      await disableUoaBillingAutoTopUp(prisma, actorContext, body,
        billingPresentation(locale, deps.uoaAssuranceResolver))
      return reply
        .header('Cache-Control', 'private, no-store')
        .status(204)
        .send()
    } catch (error) {
      const response = sendBillingError(reply, error)
      if (response) return response
      throw error
    }
  })

  app.post('/api/v1/billing-platform/billing/credits/auto-top-up/recover', { config: { sessionAuthority: 'billing' } }, async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const locale = parseBillingLocale(request, reply)
    if (!locale) return reply
    const body = parseInput(BillingActionBodySchema, request.body ?? {}, reply)
    if (!body) return reply
    try {
      reply.header('Cache-Control', 'private, no-store')
      return createApiResponse(
        await recoverUoaBillingAutoTopUp(prisma, actorContext, body,
          billingPresentation(locale, deps.uoaAssuranceResolver)),
      )
    } catch (error) {
      const response = sendBillingError(reply, error)
      if (response) return response
      throw error
    }
  })

}
