import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { createApiResponse, parseInput } from '../lib/api.js'
import { getUoaBillingStorage, setupUoaBillingStorage, recoverUoaBillingStorage } from '../services/uoa-billing-storage.js'
import { billingPresentation, parseBillingLocale, sendBillingError } from './billing-request.js'
import type { RouteDeps } from './types.js'

export const registerBillingStorageRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  app.get('/api/billing/storage', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor) return reply
    const locale = parseBillingLocale(request, reply)
    if (!locale) return reply
    try {
      reply.header('Cache-Control', 'private, no-store')
      return createApiResponse(await getUoaBillingStorage(deps.prisma, actor, billingPresentation(locale)))
    } catch (error) {
      const response = sendBillingError(reply, error)
      if (response) return response
      throw error
    }
  })
  const setupBody = z.object({ catalogId: z.string().min(1).max(256),
    consentVersion: z.literal('company-storage-auto-expansion-v1'), accepted: z.literal(true) }).strict()
  const recoveryBody = z.object({ expansionId: z.string().min(1).max(256) }).strict()
  app.post('/api/billing/storage/setup', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor) return reply
    const locale = parseBillingLocale(request, reply)
    if (!locale) return reply
    const body = parseInput(setupBody, request.body, reply)
    if (!body) return reply
    try {
      reply.header('Cache-Control', 'private, no-store')
      return createApiResponse(await setupUoaBillingStorage(deps.prisma, actor, body, billingPresentation(locale)))
    } catch (error) {
      const response = sendBillingError(reply, error)
      if (response) return response
      throw error
    }
  })
  app.post('/api/billing/storage/recover', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor) return reply
    const locale = parseBillingLocale(request, reply)
    if (!locale) return reply
    const body = parseInput(recoveryBody, request.body, reply)
    if (!body) return reply
    try {
      reply.header('Cache-Control', 'private, no-store')
      return createApiResponse(await recoverUoaBillingStorage(deps.prisma, actor,
        body.expansionId, billingPresentation(locale)))
    } catch (error) {
      const response = sendBillingError(reply, error)
      if (response) return response
      throw error
    }
  })
}
