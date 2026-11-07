import { EmptyBodySchema, FixedSeatCheckoutBodySchema, StatementQuerySchema, CreditPurchaseStatusQuerySchema,
  OfferParamsSchema, OptionParamsSchema, SubscriptionParamsSchema,
  AddonCancellationConfirmSchema, BillingActionBodySchema,
} from './billing-request-schemas.js'
import type { FastifyInstance } from 'fastify'

import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { getUoaBillingCapability } from '../services/uoa-billing-capability.js'
import {
  confirmUoaBillingRecurringAddonCancellation,
  createUoaBillingFundingRequest,
  createUoaBillingAutoTopUpSetup,
  createUoaBillingCreditTopUp,
  createUoaBillingRecurringAddonCancellationPreview,
  createUoaBillingRecurringAddonCheckout,
  disableUoaBillingAutoTopUp,
  getUoaBillingCredits,
  getUoaBillingRecurringAddons,
  recoverUoaBillingAutoTopUp,
  updateUoaBillingAutoTopUp,
} from '../services/uoa-billing-funding.js'
import {
  reconcileUoaBillingAttentionAlerts,
  reserveUoaBillingAttentionGeneration,
} from '../services/uoa-billing-alerts.js'
import { parseBillingCancellationConfirmRequest } from '../services/uoa-billing-protocol.js'
import { getUoaBillingCreditPurchaseStatus } from '../services/uoa-billing-purchase-status.js'
import {
  confirmUoaBillingCancellation,
  createUoaBillingCancellationPreview,
  executeUoaBillingHostedAction,
  getUoaBillingStatement,
} from '../services/uoa-billing-statement.js'
import { billingPresentation, parseBillingLocale, sendBillingError } from './billing-request.js'
import type { RouteDeps } from './types.js'
import { registerBillingCreditBudgetRoutes } from './billing-credit-budgets.js'
import { registerBillingCycleRoutes } from './billing-cycles.js'
import { registerBillingInvoiceRoutes } from './billing-invoices.js'
import { registerBillingRegionRoutes } from './billing-region.js'

export const registerBillingRoutes = (
  app: FastifyInstance,
  deps: RouteDeps,
): void => {
  registerBillingCreditBudgetRoutes(app, deps)
  registerBillingInvoiceRoutes(app, deps)
  registerBillingCycleRoutes(app, deps)
  registerBillingRegionRoutes(app, deps)
  const { prisma, requireActorContext } = deps
  app.get('/api/billing/capability', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    try {
      reply.header('Cache-Control', 'private, no-store')
      return createApiResponse(
        await getUoaBillingCapability(prisma, actorContext, { assuranceResolver: deps.uoaAssuranceResolver }),
      )
    } catch (error) {
      const response = sendBillingError(reply, error)
      if (response) return response
      throw error
    }
  })

  app.get('/api/billing/credits', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const locale = parseBillingLocale(request, reply)
    if (!locale) return reply
    try {
      reply.header('Cache-Control', 'private, no-store')
      let attentionGeneration: bigint | undefined
      try {
        // Reserve before the network read so overlapping responses can be
        // ordered by their start at the shared database, across API instances.
        attentionGeneration = await reserveUoaBillingAttentionGeneration(prisma, actorContext)
      } catch (error) {
        console.warn('[billing] attention generation reservation failed', error)
      }
      const credits = await getUoaBillingCredits(prisma, actorContext, billingPresentation(locale,
        deps.uoaAssuranceResolver))
      if (attentionGeneration !== undefined) {
        try {
          await reconcileUoaBillingAttentionAlerts(
            prisma, actorContext, credits.attention, attentionGeneration,
          )
        } catch (error) {
          console.warn('[billing] attention alert reconciliation failed', error)
        }
      }
      return createApiResponse(credits)
    } catch (error) {
      const response = sendBillingError(reply, error)
      if (response) return response
      throw error
    }
  })

  app.post('/api/billing/credits/funding-request', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const locale = parseBillingLocale(request, reply)
    if (!locale) return reply
    if (!parseInput(EmptyBodySchema, request.body ?? {}, reply)) return reply
    try {
      reply.header('Cache-Control', 'private, no-store')
      const result = await createUoaBillingFundingRequest(
        prisma, actorContext, billingPresentation(locale, deps.uoaAssuranceResolver),
      )
      return createApiResponse(result)
    } catch (error) {
      const response = sendBillingError(reply, error)
      if (response) return response
      throw error
    }
  })

  app.get('/api/billing/recurring-addons', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const locale = parseBillingLocale(request, reply)
    if (!locale) return reply
    try {
      reply.header('Cache-Control', 'private, no-store')
      return createApiResponse(
        await getUoaBillingRecurringAddons(prisma, actorContext, billingPresentation(locale,
          deps.uoaAssuranceResolver)),
      )
    } catch (error) {
      const response = sendBillingError(reply, error)
      if (response) return response
      throw error
    }
  })

  app.post('/api/billing/credits/top-ups/:offerId', async (request, reply) => {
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
    '/api/billing/credits/auto-top-up/options/:optionId/setup',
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
    '/api/billing/credits/auto-top-up/options/:optionId/select',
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

  app.post('/api/billing/credits/auto-top-up/disable', async (request, reply) => {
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

  app.post('/api/billing/credits/auto-top-up/recover', async (request, reply) => {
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

  app.post(
    '/api/billing/recurring-addons/offers/:offerId/subscribe',
    async (request, reply) => {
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
          await createUoaBillingRecurringAddonCheckout(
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
    },
  )

  app.post(
    '/api/billing/recurring-addons/subscriptions/:subscriptionId/cancellation/preview',
    async (request, reply) => {
      const actorContext = requireActorContext(request, reply)
      if (!actorContext) return reply
      const locale = parseBillingLocale(request, reply)
      if (!locale) return reply
      const params = parseInput(
        SubscriptionParamsSchema,
        request.params,
        reply,
        'params',
      )
      if (!params) return reply
      const body = parseInput(BillingActionBodySchema, request.body ?? {}, reply)
      if (!body) return reply
      try {
        reply.header('Cache-Control', 'private, no-store')
        return createApiResponse(
          await createUoaBillingRecurringAddonCancellationPreview(
            prisma,
            actorContext,
            { ...body, subscriptionId: params.subscriptionId },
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
    '/api/billing/recurring-addons/cancellation/confirm',
    async (request, reply) => {
      const actorContext = requireActorContext(request, reply)
      if (!actorContext) return reply
      const locale = parseBillingLocale(request, reply)
      if (!locale) return reply
      const body = parseInput(
        AddonCancellationConfirmSchema,
        request.body,
        reply,
      )
      if (!body) return reply
      try {
        reply.header('Cache-Control', 'private, no-store')
        return createApiResponse(
          await confirmUoaBillingRecurringAddonCancellation(
            prisma,
            actorContext,
            body,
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

  app.get('/api/billing/statement', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const query = parseInput(StatementQuerySchema, request.query, reply, 'query')
    if (!query) return reply
    try {
      reply.header('Cache-Control', 'private, no-store')
      return createApiResponse(
        await getUoaBillingStatement(
          prisma,
          actorContext,
          query.month,
          billingPresentation(query.locale, deps.uoaAssuranceResolver),
        ),
      )
    } catch (error) {
      const response = sendBillingError(reply, error)
      if (response) return response
      throw error
    }
  })

  const registerHostedAction = (id: 'portal' | 'upgrade'): void => {
    app.post(`/api/billing/actions/${id}`, async (request, reply) => {
      const actorContext = requireActorContext(request, reply)
      if (!actorContext) return reply
      const locale = parseBillingLocale(request, reply)
      if (!locale) return reply
      const body = parseInput(id === 'upgrade' ? FixedSeatCheckoutBodySchema : BillingActionBodySchema,
        request.body ?? {}, reply)
      if (!body) return reply
      try {
        reply.header('Cache-Control', 'private, no-store')
        return createApiResponse(
          await executeUoaBillingHostedAction(
            prisma,
            actorContext,
            { ...body, id, fixedSeatQuantity: id === 'upgrade'
              ? FixedSeatCheckoutBodySchema.parse(body).fixed_seat_quantity : undefined },
            billingPresentation(locale, deps.uoaAssuranceResolver),
          ),
        )
      } catch (error) {
        const response = sendBillingError(reply, error)
        if (response) return response
        throw error
      }
    })
  }

  registerHostedAction('upgrade')
  registerHostedAction('portal')

  app.post('/api/billing/cancellation/preview', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const locale = parseBillingLocale(request, reply)
    if (!locale) return reply
    const body = parseInput(BillingActionBodySchema, request.body ?? {}, reply)
    if (!body) return reply
    try {
      reply.header('Cache-Control', 'private, no-store')
      return createApiResponse(
        await createUoaBillingCancellationPreview(
          prisma,
          actorContext,
          body,
          billingPresentation(locale, deps.uoaAssuranceResolver),
        ),
      )
    } catch (error) {
      const response = sendBillingError(reply, error)
      if (response) return response
      throw error
    }
  })

  app.post('/api/billing/cancellation/confirm', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const locale = parseBillingLocale(request, reply)
    if (!locale) return reply
    const body = parseBillingCancellationConfirmRequest(request.body)
    if (!body) {
      sendApiError(
        reply,
        400,
        'VALIDATION_ERROR',
        'Invalid billing cancellation confirmation',
      )
      return reply
    }
    try {
      reply.header('Cache-Control', 'private, no-store')
      return createApiResponse(
        await confirmUoaBillingCancellation(
          prisma,
          actorContext,
          body,
          billingPresentation(locale, deps.uoaAssuranceResolver),
        ),
      )
    } catch (error) {
      const response = sendBillingError(reply, error)
      if (response) return response
      throw error
    }
  })

  app.get('/api/billing/credits/purchase-status', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const query = parseInput(CreditPurchaseStatusQuerySchema, request.query, reply, 'query')
    if (!query) return reply
    try {
      reply.header('Cache-Control', 'private, no-store')
      return createApiResponse(await getUoaBillingCreditPurchaseStatus(
        prisma,
        actorContext,
        query.purchase_id,
        billingPresentation(query.locale, deps.uoaAssuranceResolver),
      ))
    } catch (error) {
      const response = sendBillingError(reply, error)
      if (response) return response
      throw error
    }
  })
}
