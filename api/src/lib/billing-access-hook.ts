import type { FastifyInstance } from 'fastify'
import type { PrismaClient } from '@prisma/client'
import type { BillingAccess } from '@nessie/schemas'
import { getUoaBillingAccess } from '../services/uoa-billing-access.js'
import { UoaBillingError, type UoaBillingClientDeps } from '../services/uoa-billing-client.js'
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
    let access: BillingAccess
    try {
      access = await (deps.readAccess ?? getUoaBillingAccess)(prisma, actor, deps)
    } catch (error) {
      // Only UOA's answer holds access. A check that fails is not that answer, so ordinary work
      // continues; paid work still reserves through UOA, which refuses when it cannot answer.
      request.log.warn({ billingErrorCode: error instanceof UoaBillingError ? error.code : 'UNEXPECTED',
        upstreamStatusCode: error instanceof UoaBillingError ? error.upstream?.statusCode : undefined,
      }, 'Billing access could not be checked; the request continues')
      return
    }
    if (!access.access.allowed) {
      sendApiError(reply, 402, 'BILLING_ACCESS_REQUIRED', 'Nessie is paused for this organisation. Ask an organisation admin to restore access.')
    }
  })
}
