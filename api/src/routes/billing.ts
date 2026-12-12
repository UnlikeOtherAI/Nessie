import { EmptyBodySchema, FixedSeatCheckoutBodySchema, CreditPurchaseStatusQuerySchema,
  OfferParamsSchema, SubscriptionParamsSchema,
  AddonCancellationConfirmSchema, BillingActionBodySchema, AddonsQuerySchema,
} from './billing-request-schemas.js'
import type { FastifyInstance } from 'fastify'

import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { getUoaBillingCapability } from '../services/uoa-billing-capability.js'
import {
  confirmUoaBillingRecurringAddonCancellation,
  createUoaBillingFundingRequest,
  createUoaBillingRecurringAddonCancellationPreview,
  createUoaBillingRecurringAddonCheckout,
  getUoaBillingRecurringAddons,
} from '../services/uoa-billing-funding.js'
import { parseBillingCancellationConfirmRequest } from '../services/uoa-billing-protocol.js'
import { getUoaBillingCreditPurchaseStatus } from '../services/uoa-billing-purchase-status.js'
import {
  confirmUoaBillingCancellation,
  createUoaBillingCancellationPreview,
  executeUoaBillingHostedAction,
} from '../services/uoa-billing-statement.js'
import { billingPresentation, parseBillingLocale, sendBillingError } from './billing-request.js'
import type { RouteDeps } from './types.js'
import { registerBillingCreditBudgetRoutes } from './billing-credit-budgets.js'
import { registerBillingCycleRoutes } from './billing-cycles.js'
import { registerBillingInvoiceRoutes } from './billing-invoices.js'
import { registerBillingRegionRoutes } from './billing-region.js'
import { registerBillingOrganisationRoutes } from './billing-organisation.js'
import { registerBillingFundingActions } from './billing-funding-actions.js'

export const registerBillingRoutes = (
  app: FastifyInstance,
  deps: RouteDeps,
): void => {
  registerBillingCreditBudgetRoutes(app, deps)
  registerBillingInvoiceRoutes(app, deps)
  registerBillingCycleRoutes(app, deps)
  registerBillingRegionRoutes(app, deps)
  registerBillingOrganisationRoutes(app, deps)
  registerBillingFundingActions(app, deps)
  const { prisma, requireActorContext } = deps
  app.get('/api/v1/billing-platform/billing/capability', { config: { sessionAuthority: 'billing' } }, async (request, reply) => {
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

  app.post('/api/v1/billing-platform/billing/credits/funding-request', { config: { sessionAuthority: 'billing' } }, async (request, reply) => {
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

  app.get('/api/v1/billing-platform/billing/recurring-addons', { config: { sessionAuthority: 'billing' } }, async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const query = parseInput(AddonsQuerySchema, request.query, reply, 'query')
    if (!query) return reply
    try {
      reply.header('Cache-Control', 'private, no-store')
      return createApiResponse(
        await getUoaBillingRecurringAddons(prisma, actorContext, billingPresentation(query.locale,
          deps.uoaAssuranceResolver), { kind: 'organisation', organisation_id: query.billing_organisation_id,
          mode: query.billing_mode, epoch: query.billing_epoch, revision: query.billing_revision }),
      )
    } catch (error) {
      const response = sendBillingError(reply, error)
      if (response) return response
      throw error
    }
  })

  app.post(
    '/api/v1/billing-platform/billing/recurring-addons/offers/:offerId/subscribe',
    { config: { sessionAuthority: 'billing' } },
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
    '/api/v1/billing-platform/billing/recurring-addons/subscriptions/:subscriptionId/cancellation/preview',
    { config: { sessionAuthority: 'billing' } },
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
    '/api/v1/billing-platform/billing/recurring-addons/cancellation/confirm',
    { config: { sessionAuthority: 'billing' } },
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

  const registerHostedAction = (id: 'portal' | 'upgrade'): void => {
    app.post(`/api/v1/billing-platform/billing/actions/${id}`, { config: { sessionAuthority: 'billing' } }, async (request, reply) => {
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

  app.post('/api/v1/billing-platform/billing/cancellation/preview', { config: { sessionAuthority: 'billing' } }, async (request, reply) => {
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

  app.post('/api/v1/billing-platform/billing/cancellation/confirm', { config: { sessionAuthority: 'billing' } }, async (request, reply) => {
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

  app.get('/api/v1/billing-platform/billing/credits/purchase-status', { config: { sessionAuthority: 'billing' } }, async (request, reply) => {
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
