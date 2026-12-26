import type { FastifyBaseLogger, FastifyInstance } from 'fastify'
import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { getUoaBillingAccess } from '../services/uoa-billing-access.js'
import { createBillingAccessReuse } from '../services/billing-access-reuse.js'
import { UoaBillingError, type UoaBillingClientDeps } from '../services/uoa-billing-client.js'
import { sendApiError } from './api.js'

export const BILLING_ACCESS_PAUSED_MESSAGE =
  'Nessie is paused for this organisation. Ask an organisation admin to restore access.'

export type BillingAccessCheck = (
  actor: AuthorizedActionContext,
  log?: Pick<FastifyBaseLogger, 'warn'>,
) => Promise<boolean>

export type BillingAccessHookDeps = UoaBillingClientDeps & {
  readAccess?: typeof getUoaBillingAccess
  clock?: () => number
  checkAccess?: BillingAccessCheck
}

export const createBillingAccessGate = (
  prisma: PrismaClient,
  deps: Pick<BillingAccessHookDeps, 'assuranceResolver' | 'env' | 'fetchImpl' | 'resolveHost' | 'now' | 'randomId'
    | 'presentationLocale' | 'authorityProtocol' | 'readAccess' | 'clock'> = {},
): BillingAccessCheck => {
  // UOA's allowed answer is reused per exact subject for at most its own 30-second freshness
  // (services/billing-access-reuse.ts), so one page's parallel requests make one UOA read.
  const access = createBillingAccessReuse(
    (actor) => (deps.readAccess ?? getUoaBillingAccess)(prisma, actor, deps), deps.clock)
  return async (actor, log) => {
    if (!actor.actionContext.uoaIdentity) return true
    try {
      return await access.isAllowed(actor)
    } catch (error) {
      // Only UOA's answer holds access. A check that fails is not that answer, so ordinary work
      // continues; paid work still reserves through UOA, which refuses when it cannot answer.
      log?.warn({
        billingErrorCode: error instanceof UoaBillingError ? error.code : 'UNEXPECTED',
        upstreamStatusCode: error instanceof UoaBillingError ? error.upstream?.statusCode : undefined,
      }, 'Billing access could not be checked; the request continues')
      return true
    }
  }
}

/** Register after authentication. Session, delegated agent and voice actors use the same financial gate. */
export const registerBillingAccessHook = (
  app: FastifyInstance,
  prisma: PrismaClient,
  deps: BillingAccessHookDeps = {},
): void => {
  const checkAccess = deps.checkAccess ?? createBillingAccessGate(prisma, deps)
  if (!app.hasDecorator('checkBillingAccess')) app.decorate('checkBillingAccess', checkAccess)
  app.addHook('preHandler', async (request, reply) => {
    const route = request.routeOptions.config
    const actor = request.actorContext
    const credential = request.agentCredential
    // Multi-team and all-teams MCP credentials can target teams outside their home organisation;
    // the MCP endpoint gates each admitted target team's organisation instead of blocking on the home org.
    const multiTeamAgent = Boolean(route.agentCredential && credential
      && (credential.allTeams || credential.hasAdditionalTeams))
    // Identity, organisation administration and billing recovery remain reachable.
    // Invitation delivery and every funded dispatch have their own authoritative UOA payment gate.
    // Moving an existing browser session to its team origin is part of opening billing.
    const tenantHandoff = request.method === 'POST' && request.routeOptions.url === '/api/auth/tenant-handoff'
    if (reply.sent || route.public || tenantHandoff || (request.method === 'GET' && route.billingRecovery)
      || route.sessionAuthority === 'organization' || route.sessionAuthority === 'billing'
      // A heartbeat records presence; it is not work a billing hold pauses, so it asks UOA nothing.
      || route.presenceOnly || multiTeamAgent || !actor?.actionContext.uoaIdentity) return
    if (!await checkAccess(actor, request.log)) {
      return sendApiError(reply, 402, 'BILLING_ACCESS_REQUIRED', BILLING_ACCESS_PAUSED_MESSAGE)
    }
  })
}
