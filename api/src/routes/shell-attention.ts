import { timeAdmission } from '../lib/request-timing.js'
import type { FastifyInstance } from 'fastify'
import { BillingAccessSchema, isAdminActor } from '@nessie/schemas'
import { z } from 'zod'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { BILLING_ACCESS_REFUSAL } from '../lib/billing-access-hook.js'
import { readAuthMe } from './auth-me.js'
import { readBillingAccess } from './billing-organisation.js'
import { readShellComposite } from './shell-composite.js'
import { shellReadContext, ShellReadRefusal } from './shell-operation.js'
import type { ShellReads } from './shell.js'
import type { RouteDeps } from './types.js'

export const ShellAttentionQuerySchema = z.object({
  activityLimit: z.coerce.number().int().min(1).max(200).default(20),
})

export const registerShellAttentionRoutes = (app: FastifyInstance, deps: RouteDeps, reads: ShellReads): void => {
  app.get('/api/shell/attention', { config: { public: true, sessionAuthority: 'selected-team' } }, async (request, reply) => {
    const state = await timeAdmission(() => deps.authenticateRequest(request, reply))
    if (!state) return reply
    if (state.authority !== 'selected-team') {
      return sendApiError(reply, 401, 'REFRESH_REAUTH_REQUIRED', 'Renew your session to verify your current team access.')
    }
    const actor = state.actorContext
    if (!deps.requireUserActor(actor, reply)) return reply
    const query = parseInput(ShellAttentionQuerySchema, request.query, reply)
    if (!query) return reply
    reply.header('Cache-Control', 'private, no-store')
    const read = shellReadContext(actor, request, {})
    const session = await readShellComposite(request, {
      sessionMe: () => readAuthMe(deps, { actor, authenticatedState: state,
        uoaReadScope: read.uoaReadScope, ip: request.ip }),
      billingAccess: () => actor.actionContext.uoaIdentity ? readBillingAccess(deps, read) : Promise.resolve(null),
    }, { sessionMe: '/api/auth/me', billingAccess: '/api/billing/access' })
    const billing = BillingAccessSchema.safeParse('billingAccess' in session ? session.billingAccess : undefined)
    const held = billing.success && !billing.data.access.allowed
    const guarded = (operation: () => Promise<unknown>) => async () => {
      if (held) throw new ShellReadRefusal(BILLING_ACCESS_REFUSAL)
      return operation()
    }
    // Same source reconciliation as the former invisible billing poll.
    const content = await readShellComposite(request, {
      billingAttention: guarded(async () => actor.actionContext.uoaIdentity && isAdminActor(actor)
        ? reads.refreshBillingAttention(read) : { ok: true }),
      summary: guarded(() => reads.readSummary(read)),
      unreadDirectMessages: guarded(() => reads.readUnreadDirectMessages(read)),
      threadActivity: guarded(() => reads.readThreadActivity({ ...read, input: { limit: query.activityLimit } })),
      presence: guarded(() => reads.readPresence(read)), archiveAccess: guarded(() => reads.readArchiveAccess(read)),
      failedWorkflowRuns: guarded(() => reads.readFailedWorkflowRuns(read)),
      banner: guarded(() => reads.readBanner()), news: guarded(() => reads.readNewsSummary(actor.actor.actorId)),
    }, { summary: '/api/alerts/summary', unreadDirectMessages: '/api/direct-messages/unread',
      threadActivity: '/api/threads/activity', presence: '/api/presence', archiveAccess: '/api/teams/:teamId/archive/access',
      failedWorkflowRuns: '/api/workflow-runs', banner: '/api/announcements/banner', news: '/api/news/summary',
      billingAttention: '/api/billing/overview' })
    return createApiResponse({ ...session, ...content, refusals: { ...session.refusals, ...content.refusals } })
  })
}
