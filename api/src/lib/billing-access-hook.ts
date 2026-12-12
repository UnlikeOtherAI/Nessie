import type { FastifyInstance } from 'fastify'
import type { PrismaClient } from '@prisma/client'
import { getUoaBillingAccess } from '../services/uoa-billing-access.js'
import { createBillingAccessReuse } from '../services/billing-access-reuse.js'
import { UoaBillingError, type UoaBillingClientDeps } from '../services/uoa-billing-client.js'
import { sendApiError } from './api.js'

/** Register after authentication. Session, delegated agent and voice actors use the same financial gate. */
export const registerBillingAccessHook = (app: FastifyInstance, prisma: PrismaClient,
  deps: UoaBillingClientDeps & { readAccess?: typeof getUoaBillingAccess; clock?: () => number } = {}): void => {
  // UOA's allowed answer is reused per exact subject for at most its own 30-second freshness
  // (services/billing-access-reuse.ts), so one page's parallel requests make one UOA read.
  const access = createBillingAccessReuse(
    (actor) => (deps.readAccess ?? getUoaBillingAccess)(prisma, actor, deps), deps.clock)
  app.addHook('preHandler', async (request, reply) => {
    const route = request.routeOptions.config
    const actor = request.actorContext
    // Identity, organisation administration and billing recovery remain reachable.
    // Invitation delivery and every funded dispatch have their own authoritative UOA payment gate.
    // Moving an existing browser session to its team origin is part of opening billing.
    const tenantHandoff = request.method === 'POST' && request.routeOptions.url === '/api/auth/tenant-handoff'
    if (reply.sent || route.public || tenantHandoff || (request.method === 'GET' && route.billingRecovery)
      || route.sessionAuthority === 'organization' || route.sessionAuthority === 'billing'
      // A heartbeat records presence; it is not work a billing hold pauses, so it asks UOA nothing.
      || route.presenceOnly || !actor?.actionContext.uoaIdentity) return
    let allowed: boolean
    try {
      allowed = await access.isAllowed(actor)
    } catch (error) {
      // Only UOA's answer holds access. A check that fails is not that answer, so ordinary work
      // continues; paid work still reserves through UOA, which refuses when it cannot answer.
      request.log.warn({ billingErrorCode: error instanceof UoaBillingError ? error.code : 'UNEXPECTED',
        upstreamStatusCode: error instanceof UoaBillingError ? error.upstream?.statusCode : undefined,
      }, 'Billing access could not be checked; the request continues')
      return
    }
    if (!allowed) {
      return sendApiError(reply, 402, 'BILLING_ACCESS_REQUIRED', 'Nessie is paused for this organisation. Ask an organisation admin to restore access.')
    }
  })
}
