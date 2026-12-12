import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { createApiResponse, parseInput } from '../lib/api.js'
import { getUoaBillingCapability } from '../services/uoa-billing-capability.js'
import { UoaBillingError } from '../services/uoa-billing-client.js'
import {
  downloadUoaBillingCycleDocument,
  getUoaBillingCycle,
  listUoaBillingCycles,
} from '../services/uoa-billing-cycles.js'
import { BillingLocaleQuerySchema, billingPresentation, sendBillingError } from './billing-request.js'
import type { RouteDeps } from './types.js'

const EmptyBodySchema = z.object({}).strict()
const CycleCursorQuerySchema = BillingLocaleQuerySchema.extend({
  cursor: z.string().min(1).max(2048).optional(),
  billing_mode: z.enum(['live', 'sandbox']).optional(),
}).strict()
const CycleDetailQuerySchema = BillingLocaleQuerySchema.extend({
  billing_mode: z.enum(['live', 'sandbox']).optional(),
  cycle_id: z.string().regex(/^(?:[A-Za-z0-9_-]{1,256}|preview:\d{4}-(?:0[1-9]|1[0-2]):(?:team|organisation))$/),
}).strict()
const CycleDownloadBodySchema = CycleDetailQuerySchema.omit({ locale: true }).extend({
  document_id: z.string().regex(/^[A-Za-z0-9_-]{1,256}$/),
})

export const registerBillingCycleRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  const { prisma, requireActorContext } = deps
  const requireCycleManager = async (
    actor: Parameters<typeof getUoaBillingCapability>[1],
  ): Promise<void> => {
    const capability = await getUoaBillingCapability(prisma, actor, { assuranceResolver: deps.uoaAssuranceResolver })
    if (!capability.canManageBilling) {
      throw new UoaBillingError('UOA_BILLING_FORBIDDEN',
        'Billing cycles require a billing manager.', 403)
    }
  }

  app.get('/api/v1/billing-platform/billing/cycles', { config: { sessionAuthority: 'billing' } }, async (request, reply) => {
    const actor = requireActorContext(request, reply)
    if (!actor) return reply
    const query = parseInput(CycleCursorQuerySchema, request.query, reply, 'query')
    if (!query) return reply
    try {
      await requireCycleManager(actor)
      reply.header('Cache-Control', 'private, no-store')
      return createApiResponse(await listUoaBillingCycles(
        prisma, actor, query.cursor, billingPresentation(query.locale, deps.uoaAssuranceResolver), query.billing_mode))
    } catch (error) {
      const response = sendBillingError(reply, error)
      if (response) return response
      throw error
    }
  })

  app.get('/api/v1/billing-platform/billing/cycles/detail', { config: { sessionAuthority: 'billing' } }, async (request, reply) => {
    const actor = requireActorContext(request, reply)
    if (!actor) return reply
    const query = parseInput(CycleDetailQuerySchema, request.query, reply, 'query')
    if (!query) return reply
    try {
      await requireCycleManager(actor)
      reply.header('Cache-Control', 'private, no-store')
      return createApiResponse(await getUoaBillingCycle(
        prisma, actor, query.cycle_id, billingPresentation(query.locale,
          deps.uoaAssuranceResolver), query.billing_mode))
    } catch (error) {
      const response = sendBillingError(reply, error)
      if (response) return response
      throw error
    }
  })

  app.post('/api/v1/billing-platform/billing/cycles/download', { config: { sessionAuthority: 'billing' } }, async (request, reply) => {
    const actor = requireActorContext(request, reply)
    if (!actor) return reply
    if (!parseInput(EmptyBodySchema, request.query, reply, 'query')) return reply
    const body = parseInput(CycleDownloadBodySchema, request.body, reply)
    if (!body) return reply
    try {
      await requireCycleManager(actor)
      const document = await downloadUoaBillingCycleDocument(
        prisma, actor, body.cycle_id, body.document_id,
        { assuranceResolver: deps.uoaAssuranceResolver }, body.billing_mode)
      return reply.header('Cache-Control', 'private, no-store')
        .header('Content-Disposition', `attachment; filename="${document.filename}"`)
        .header('X-Content-Type-Options', 'nosniff')
        .type(document.contentType).send(document.bytes)
    } catch (error) {
      const response = sendBillingError(reply, error)
      if (response) return response
      throw error
    }
  })

}
