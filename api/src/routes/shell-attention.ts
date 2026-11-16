import type { FastifyInstance } from 'fastify'
import { BillingAccessSchema, MeResponseSchema, isAdminActor } from '@nessie/schemas'
import { createApiResponse, sendApiError } from '../lib/api.js'
import { buildMeResponse } from '../services/auth.js'
import { getUoaBillingAccess } from '../services/uoa-billing-access.js'
import { visitorCountry } from '../services/visitor-country.js'
import { readShellMember } from './shell-read.js'
import type { ShellReads } from './shell.js'
import type { RouteDeps } from './types.js'

/** One admitted request; the single routes remain the live-event refresh owners. */
export const registerShellAttentionRoutes = (app: FastifyInstance, deps: RouteDeps, reads: ShellReads): void => {
  // Like boot, billing recovery must remain reachable while access is held.
  // Public here bypasses the automatic gate, never authentication/admission.
  app.get('/api/shell/attention', { config: { public: true, sessionAuthority: 'selected-team' } }, async (request, reply) => {
    const state = await deps.authenticateRequest(request, reply)
    if (!state) return reply
    if (state.authority !== 'selected-team') {
      return sendApiError(reply, 401, 'REFRESH_REAUTH_REQUIRED', 'Renew your session to verify your current team access.')
    }
    const actor = state.actorContext
    if (!deps.requireUserActor(actor, reply)) return reply
    reply.header('Cache-Control', 'private, no-store')
    const [me, billingAccess, detectedCountry] = await Promise.all([
      buildMeResponse(deps.prisma, state.user, state.claims, deps.config,
        { assuranceResolver: deps.uoaAssuranceResolver, admittedActor: actor }),
      actor.actionContext.uoaIdentity
        ? getUoaBillingAccess(deps.prisma, actor, { assuranceResolver: deps.uoaAssuranceResolver })
        : Promise.resolve(null),
      visitorCountry(request.ip),
    ])
    const session = { sessionMe: MeResponseSchema.parse({ ...me, detectedCountry }),
      billingAccess: billingAccess === null ? null : BillingAccessSchema.parse(billingAccess) }
    if (billingAccess?.access.allowed === false) return createApiResponse(session)

    // This is the same authoritative overview reconciliation the shell used
    // to poll invisibly. Its failure must not take down unrelated badges.
    if (actor.actionContext.uoaIdentity && isAdminActor(actor)) {
      try { await reads.refreshBillingAttention(request, actor) }
      catch { request.log.warn('Organisation billing notifications could not be refreshed') }
    }
    const members: Record<string, unknown> = { ...session }
    for (const [name, read] of Object.entries({
      summary: reads.readSummary, unreadDirectMessages: reads.readUnreadDirectMessages,
      threadActivity: reads.readThreadActivity, presence: reads.readPresence,
      archiveAccess: reads.readArchiveAccess, failedWorkflowRuns: reads.readFailedWorkflowRuns,
    })) {
      members[name] = await readShellMember(read, request, reply)
      if (reply.sent) return reply
    }
    const [banner, news] = await Promise.all([reads.readBanner(), reads.readNewsSummary(actor.actor.actorId)])
    return createApiResponse({ ...members, banner, news })
  })
}
