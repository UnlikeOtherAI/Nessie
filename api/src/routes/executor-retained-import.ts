import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { prepareActorHumanAuthority } from '@nessie/runtime'
import { createRetainedImportChallenge, commitRetainedImportConsent, revokeRetainedImportGrant,
  readRetainedImportGrant, listRetainedImportGrants, createRetainedImportReadLease, checkRetainedImportReadLease,
  reportRetainedIssuerOffer, reportRetainedIssuerPossession, issueRetainedImportVerification,
  withdrawRetainedImportLocally, pendingRetainedIssuerActions } from '@nessie/executor-manage'
import { RetainedImportChallengeInputSchema, RetainedImportCommitSchema,
  RetainedImportLeaseCheckSchema, RetainedImportLeaseInputSchema, RetainedIssuerOfferReportSchema,
  RetainedIssuerProofReportSchema, RetainedImportVerificationRequestSchema, RetainedImportWithdrawalSchema,
  RetainedIssuerPendingRequestSchema } from '@nessie/schemas'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { sendExecutorError } from './executor-route-errors.js'
import type { RouteDeps } from './types.js'
import { registerRetainedIssuerRoutes } from './executor-retained-issuers.js'

const GrantParams = z.object({ grantId: z.string().uuid() }).strict()
const DaemonOperation = z.discriminatedUnion('operation', [RetainedImportCommitSchema, RetainedImportLeaseCheckSchema,
  RetainedIssuerOfferReportSchema, RetainedIssuerProofReportSchema, RetainedImportVerificationRequestSchema,
  RetainedImportWithdrawalSchema, RetainedIssuerPendingRequestSchema])

/** Person/tool doorways use the same canonical service. No UI or MCP-specific
 * consent bypass: local approval belongs to the protected source-owner tray.
 */
export function registerRetainedImportRoutes(app: FastifyInstance, deps: RouteDeps): void {
  registerRetainedIssuerRoutes(app, deps)
  app.get('/api/v1/executors/retained-t3-import/grants', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return reply
    const params = parseInput(z.object({ executorId: z.string().uuid() }).strict(), request.query, reply)
    if (!params) return reply
    reply.header('Cache-Control', 'no-store')
    try { return createApiResponse(await listRetainedImportGrants(deps.prisma, actor, params.executorId)) }
    catch (error) { if (sendExecutorError(reply, error)) return reply; throw error }
  })
  app.post('/api/v1/executors/retained-t3-import/challenges', async (request, reply) => {
    const caller = deps.requireActorContext(request, reply)
    if (!caller || !deps.requireUserActor(caller, reply)) return reply
    const input = parseInput(RetainedImportChallengeInputSchema, request.body, reply)
    if (!input) return reply
    reply.header('Cache-Control', 'no-store')
    try {
      const actor = await prepareActorHumanAuthority(deps.humanAuthority, caller, { fresh: true })
      if (actor.decision.status === 'unavailable') {
        return sendApiError(reply, 503, 'RETAINED_IMPORT_UNAVAILABLE', 'Current identity authority is unavailable.')
      }
      if (!actor.actorContext) return sendApiError(reply, 403, 'SCOPE_ENTITLEMENT_DENIED', 'Current admission required.')
      return createApiResponse(await createRetainedImportChallenge(deps.prisma, actor.actorContext, input))
    } catch (error) { if (sendExecutorError(reply, error)) return reply; throw error }
  })
  app.post('/api/v1/executors/retained-t3-import/leases', async (request, reply) => {
    const caller = deps.requireActorContext(request, reply)
    if (!caller || !deps.requireUserActor(caller, reply)) return reply
    const input = parseInput(RetainedImportLeaseInputSchema, request.body, reply)
    if (!input) return reply
    reply.header('Cache-Control', 'no-store')
    try {
      const actor = await prepareActorHumanAuthority(deps.humanAuthority, caller, { fresh: true })
      if (actor.decision.status === 'unavailable') {
        return sendApiError(reply, 503, 'RETAINED_IMPORT_UNAVAILABLE', 'Current identity authority is unavailable.')
      }
      if (!actor.actorContext) return sendApiError(reply, 403, 'SCOPE_ENTITLEMENT_DENIED', 'Current admission required.')
      return createApiResponse(await createRetainedImportReadLease(deps.prisma, actor.actorContext, input))
    } catch (error) { if (sendExecutorError(reply, error)) return reply; throw error }
  })
  app.get('/api/v1/executors/retained-t3-import/grants/:grantId', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return reply
    const params = parseInput(GrantParams, request.params, reply)
    if (!params) return reply
    reply.header('Cache-Control', 'no-store')
    try { return createApiResponse(await readRetainedImportGrant(deps.prisma, actor, params.grantId)) }
    catch (error) { if (sendExecutorError(reply, error)) return reply; throw error }
  })
  app.delete('/api/v1/executors/retained-t3-import/grants/:grantId', async (request, reply) => {
    const caller = deps.requireActorContext(request, reply)
    if (!caller || !deps.requireUserActor(caller, reply)) return reply
    const params = parseInput(GrantParams, request.params, reply)
    if (!params) return reply
    try {
      const actor = await prepareActorHumanAuthority(deps.humanAuthority, caller, { fresh: true })
      if (actor.decision.status === 'unavailable') {
        return sendApiError(reply, 503, 'RETAINED_IMPORT_UNAVAILABLE', 'Current identity authority is unavailable.')
      }
      if (!actor.actorContext) return sendApiError(reply, 403, 'SCOPE_ENTITLEMENT_DENIED', 'Current admission required.')
      return createApiResponse(await revokeRetainedImportGrant(deps.prisma, actor.actorContext, params.grantId))
    } catch (error) { if (sendExecutorError(reply, error)) return reply; throw error }
  })
  app.post('/api/executor-daemon/retained-import', { config: { public: true } }, async (request, reply) => {
    const input = parseInput(DaemonOperation, request.body, reply)
    if (!input) return reply
    reply.header('Cache-Control', 'no-store')
    try {
      if (input.operation === 'issuer.offer') return createApiResponse(await reportRetainedIssuerOffer(deps.prisma, input))
      if (input.operation === 'issuer.pending') return createApiResponse(await pendingRetainedIssuerActions(deps.prisma, input))
      if (input.operation === 'issuer.proof') return createApiResponse(await reportRetainedIssuerPossession(deps.prisma, input))
      if (input.operation === 'verification.issue') {
        return createApiResponse(await issueRetainedImportVerification(deps.prisma, input))
      }
      if (input.operation === 'consent.withdraw') {
        return createApiResponse(await withdrawRetainedImportLocally(deps.prisma, input))
      }
      return createApiResponse(input.operation === 'consent.commit'
        ? await commitRetainedImportConsent(deps.prisma, deps.humanAuthority, input)
        : await checkRetainedImportReadLease(deps.prisma, deps.humanAuthority, input))
    } catch (error) { if (sendExecutorError(reply, error)) return reply; throw error }
  })
}
