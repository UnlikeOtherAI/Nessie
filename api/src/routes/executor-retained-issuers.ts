import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { prepareActorHumanAuthority } from '@nessie/runtime'
import { discoverRetainedImportIssuers, createRetainedIssuerEnrollment, readRetainedIssuerEnrollment,
  revokeRetainedIssuerEnrollment, startRetainedIssuerVerification, approveRetainedIssuerEnrollment } from '@nessie/executor-manage'
import { RetainedIssuerEnrollmentInputSchema, RetainedIssuerApproveSchema,
  ExecutorVerificationChallengeSchema } from '@nessie/schemas'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { sendExecutorError } from './executor-route-errors.js'
import { rateLimitForRules } from '../services/rate-limit-rules.js'
import { guardAuthRequest } from './auth-rate-limit.js'
import type { RouteDeps } from './types.js'

const Params = z.object({ enrollmentId: z.string().uuid() }).strict()
const path = '/api/v1/executors/retained-t3-import/issuer-enrollments'

export function registerRetainedIssuerRoutes(app: FastifyInstance, deps: RouteDeps): void {
  app.get('/api/v1/executors/retained-t3-import/issuers', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return reply
    const input = parseInput(z.object({ executorId: z.string().uuid() }).strict(), request.query, reply)
    if (!input) return reply
    reply.header('Cache-Control', 'no-store')
    try { return createApiResponse(await discoverRetainedImportIssuers(deps.prisma, actor, input.executorId)) }
    catch (error) { if (sendExecutorError(reply, error)) return reply; throw error }
  })
  app.post(path, async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return reply
    const input = parseInput(RetainedIssuerEnrollmentInputSchema, request.body, reply)
    if (!input) return reply
    reply.header('Cache-Control', 'no-store')
    try { return createApiResponse(await createRetainedIssuerEnrollment(deps.prisma, actor, input)) }
    catch (error) { if (sendExecutorError(reply, error)) return reply; throw error }
  })
  app.get(path + '/:enrollmentId', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return reply
    const params = parseInput(Params, request.params, reply)
    if (!params) return reply
    reply.header('Cache-Control', 'no-store')
    try { return createApiResponse(await readRetainedIssuerEnrollment(deps.prisma, actor, params.enrollmentId)) }
    catch (error) { if (sendExecutorError(reply, error)) return reply; throw error }
  })
  app.delete(path + '/:enrollmentId', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return reply
    const params = parseInput(Params, request.params, reply)
    if (!params) return reply
    try {
      const prepared = await prepareActorHumanAuthority(deps.humanAuthority, actor, { fresh: true })
      if (prepared.decision.status === 'unavailable') {
        return sendApiError(reply, 503, 'RETAINED_IMPORT_UNAVAILABLE', 'Current identity authority is unavailable.')
      }
      if (!prepared.actorContext) return sendApiError(reply, 403, 'SCOPE_ENTITLEMENT_DENIED', 'Current admission required.')
      return createApiResponse(await revokeRetainedIssuerEnrollment(
        deps.prisma, prepared.actorContext, params.enrollmentId,
      ))
    }
    catch (error) { if (sendExecutorError(reply, error)) return reply; throw error }
  })
  // These two endpoints are interactive-human only. Do not register them with
  // WebMCP, MCP or generic page actions; UOA verification is not a tool token.
  for (const action of ['verification', 'approve'] as const) {
    app.post(path + '/:enrollmentId/' + action, async (request, reply) => {
      const caller = deps.requireActorContext(request, reply)
      if (!caller || !deps.requireUserActor(caller, reply)) return reply
      if (caller.actionContext.agentCredentialId || !caller.actionContext.uoaIdentity) {
        return sendApiError(reply, 403, 'SCOPE_ENTITLEMENT_DENIED', 'Interactive UOA approval required.')
      }
      const params = parseInput(Params, request.params, reply)
      if (!params) return reply
      if (!await guardAuthRequest(deps.rateLimiter, rateLimitForRules(deps.config.api.rateLimit, 'stepUpIp'),
        request, reply, { account: rateLimitForRules(deps.config.api.rateLimit, 'stepUpAccount'),
          accountIdentity: caller.actor.actorId, auditContext: caller })) return reply
      reply.header('Cache-Control', 'no-store')
      try {
        const prepared = await prepareActorHumanAuthority(deps.humanAuthority, caller, { fresh: true })
        if (prepared.decision.status === 'unavailable') {
        return sendApiError(reply, 503, 'RETAINED_IMPORT_UNAVAILABLE', 'Current identity authority is unavailable.')
      }
      if (!prepared.actorContext) return sendApiError(reply, 403, 'SCOPE_ENTITLEMENT_DENIED', 'Current admission required.')
        if (action === 'verification') return createApiResponse(ExecutorVerificationChallengeSchema.parse(
          await startRetainedIssuerVerification(deps.prisma, prepared.actorContext, params.enrollmentId,
            deps.uoaAssuranceResolver)))
        const input = parseInput(RetainedIssuerApproveSchema, request.body, reply)
        if (!input) return reply
        return createApiResponse(await approveRetainedIssuerEnrollment(deps.prisma, prepared.actorContext,
          params.enrollmentId, input, deps.uoaAssuranceResolver))
      } catch (error) { if (sendExecutorError(reply, error)) return reply; throw error }
    })
  }
}
