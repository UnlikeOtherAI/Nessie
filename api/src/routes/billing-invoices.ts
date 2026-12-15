import type { FastifyInstance } from 'fastify'
import { z } from 'zod'

import { createApiResponse, parseInput } from '../lib/api.js'
import { getUoaBillingCapability } from '../services/uoa-billing-capability.js'
import { UoaBillingError } from '../services/uoa-billing-client.js'
import {
  downloadUoaBillingInvoice,
  getUoaBillingInvoice,
  listUoaBillingInvoices,
} from '../services/uoa-billing-invoices.js'
import { BillingLocaleQuerySchema, billingPresentation, sendBillingError } from './billing-request.js'
import type { RouteDeps } from './types.js'

const EmptyBodySchema = z.object({}).strict()
const InvoiceIdSchema = z.string().regex(/^[A-Za-z0-9_:-]{1,256}$/)
const InvoiceListQuerySchema = BillingLocaleQuerySchema.extend({
  charge_month: z.string().regex(/^\d{4}-(?:0[1-9]|1[0-2])$/),
  cursor: z.string().min(1).max(2048).optional(),
  billing_mode: z.enum(['live', 'sandbox']).optional(),
}).strict()
const InvoiceDetailQuerySchema = BillingLocaleQuerySchema.extend({
  billing_mode: z.enum(['live', 'sandbox']).optional(),
  invoice_id: InvoiceIdSchema,
  charge_month: z.string().regex(/^\d{4}-(?:0[1-9]|1[0-2])$/).optional(),
}).strict()
const InvoiceDownloadBodySchema = z.object({
  billing_mode: z.enum(['live', 'sandbox']).optional(),
  invoice_id: InvoiceIdSchema,
  document_id: InvoiceIdSchema,
}).strict()

export const registerBillingInvoiceRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  const { prisma, requireActorContext } = deps
  const requireManager = async (
    actor: Parameters<typeof getUoaBillingCapability>[1],
  ): Promise<void> => {
    const capability = await getUoaBillingCapability(prisma, actor, { assuranceResolver: deps.uoaAssuranceResolver })
    if (!capability.canManageBilling) {
      throw new UoaBillingError('UOA_BILLING_FORBIDDEN',
        'Invoices require a billing manager.', 403)
    }
  }

  app.get('/api/v1/billing-platform/billing/invoices', { config: { sessionAuthority: 'billing' } }, async (request, reply) => {
    const actor = requireActorContext(request, reply)
    if (!actor) return reply
    const query = parseInput(InvoiceListQuerySchema, request.query, reply, 'query')
    if (!query) return reply
    try {
      await requireManager(actor)
      reply.header('Cache-Control', 'private, no-store')
      return createApiResponse(await listUoaBillingInvoices(
        prisma, actor, query.charge_month, query.cursor,
        billingPresentation(query.locale, deps.uoaAssuranceResolver), query.billing_mode))
    } catch (error) {
      const response = sendBillingError(reply, error)
      if (response) return response
      throw error
    }
  })

  app.get('/api/v1/billing-platform/billing/invoices/detail', { config: { sessionAuthority: 'billing' } }, async (request, reply) => {
    const actor = requireActorContext(request, reply)
    if (!actor) return reply
    const query = parseInput(InvoiceDetailQuerySchema, request.query, reply, 'query')
    if (!query) return reply
    try {
      await requireManager(actor)
      reply.header('Cache-Control', 'private, no-store')
      return createApiResponse(await getUoaBillingInvoice(
        prisma, actor, query.invoice_id, query.charge_month, billingPresentation(query.locale,
          deps.uoaAssuranceResolver), query.billing_mode))
    } catch (error) {
      const response = sendBillingError(reply, error)
      if (response) return response
      throw error
    }
  })

  app.post('/api/v1/billing-platform/billing/invoices/download', { config: { sessionAuthority: 'billing' } }, async (request, reply) => {
    const actor = requireActorContext(request, reply)
    if (!actor) return reply
    if (!parseInput(EmptyBodySchema, request.query, reply, 'query')) return reply
    const body = parseInput(InvoiceDownloadBodySchema, request.body, reply)
    if (!body) return reply
    try {
      await requireManager(actor)
      const document = await downloadUoaBillingInvoice(
        prisma, actor, body.invoice_id, body.document_id,
        { assuranceResolver: deps.uoaAssuranceResolver }, body.billing_mode)
      await requireManager(actor)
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
