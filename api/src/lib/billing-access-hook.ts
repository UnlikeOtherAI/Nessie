import type { FastifyInstance } from 'fastify'
import type { PrismaClient } from '@prisma/client'
import { getUoaBillingAccess } from '../services/uoa-billing-access.js'
import type { UoaBillingClientDeps } from '../services/uoa-billing-client.js'
import { sendApiError } from './api.js'

/** Register after authentication. Session, delegated agent and voice actors use the same financial gate. */
export const registerBillingAccessHook = (app: FastifyInstance, prisma: PrismaClient,
  deps: UoaBillingClientDeps & { readAccess?: typeof getUoaBillingAccess } = {}): void => {
  app.addHook('preHandler', async (request, reply) => {
    const route = request.routeOptions.config
    const actor = request.actorContext
    // Identity, organisation administration and billing recovery remain reachable.
    // Invitation delivery and every funded dispatch have their own authoritative UOA payment gate.
    if (reply.sent || route.public || route.sessionAuthority === 'organization' || route.sessionAuthority === 'billing'
      || !actor?.actionContext.uoaIdentity) return
    try {
      const access = await (deps.readAccess ?? getUoaBillingAccess)(prisma, actor, deps)
      if (!access.access.allowed) {
        sendApiError(reply, 402, 'BILLING_ACCESS_REQUIRED', 'Access needs attention. Please contact your organisation administrator.')
      }
    } catch {
      sendApiError(reply, 503, 'BILLING_ACCESS_UNAVAILABLE', 'Access could not be checked. Please try again.')
    }
  })
}
