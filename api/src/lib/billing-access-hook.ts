import type { FastifyInstance } from 'fastify'
import type { PrismaClient } from '@prisma/client'
import { getUoaBillingAccess } from '../services/uoa-billing-access.js'
import { billingAccessReuseFor } from '../services/billing-access-reuse.js'
import { UoaBillingError, type UoaBillingClientDeps } from '../services/uoa-billing-client.js'
import { sendApiError } from './api.js'

/** Shared by ordinary requests and shell boot's per-part held responses. */
export const BILLING_ACCESS_REFUSAL = {
  status: 402,
  code: 'BILLING_ACCESS_REQUIRED',
  message: 'Nessie is paused for this organisation. Ask an organisation admin to restore access.',
} as const

/** Register after authentication. Session, delegated agent and voice actors use the same financial gate. */
export const registerBillingAccessHook = (app: FastifyInstance, prisma: PrismaClient,
  deps: UoaBillingClientDeps & { readAccess?: typeof getUoaBillingAccess; clock?: () => number } = {}): void => {
  // UOA's allowed answer is reused per exact subject for at most its own 30-second freshness
  // (services/billing-access-reuse.ts), so one page's parallel requests make one UOA read.
  const access = billingAccessReuseFor(prisma, deps)
  app.addHook('preHandler', async (request, reply) => {
    const route = request.routeOptions.config
    const actor = request.actorContext
    // Identity, organisation administration and billing recovery remain reachable.
    // Invitation delivery and every funded dispatch have their own authoritative UOA payment gate.
    if (reply.sent || route.public || route.sessionAuthority === 'organization' || route.sessionAuthority === 'billing'
      || !actor?.actionContext.uoaIdentity) return
    let allowed: boolean
    try {
      allowed = !request.headers.upgrade && (request.method === 'GET' || request.method === 'HEAD')
        ? await access.isAllowed(actor)
        : (await access.readFresh(actor)).access.allowed
    } catch (error) {
      // Only UOA's answer holds access. A check that fails is not that answer, so ordinary work
      // continues; paid work still reserves through UOA, which refuses when it cannot answer.
      request.log.warn({ billingErrorCode: error instanceof UoaBillingError ? error.code : 'UNEXPECTED',
        upstreamStatusCode: error instanceof UoaBillingError ? error.upstream?.statusCode : undefined,
      }, 'Billing access could not be checked; the request continues')
      return
    }
    if (!allowed) {
      sendApiError(reply, BILLING_ACCESS_REFUSAL.status, BILLING_ACCESS_REFUSAL.code, BILLING_ACCESS_REFUSAL.message)
    }
  })
}
