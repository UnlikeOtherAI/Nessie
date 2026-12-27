import { routeParams } from '../lib/request-input.js'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import type { ExecutorVerificationTarget } from '@nessie/executor-manage'
import { UoaOrgRequestRejectedError, UoaOrgRequestUnavailableError } from '@nessie/runtime'
import { ConfirmExecutorAccessChangeBodySchema } from '../contracts/executors.js'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { executorSsoVerification } from '../services/executor-sso-verification.js'
import { rateLimitForRules } from '../services/rate-limit-rules.js'
import { guardAuthRequest } from './auth-rate-limit.js'
import { sendExecutorError } from './executor-route-errors.js'
import type { RouteDeps } from './types.js'

export const sendExecutorSsoError = (reply: FastifyReply, error: unknown): boolean => {
  if (sendExecutorError(reply, error)) return true
  if (error instanceof UoaOrgRequestRejectedError) {
    const message = error.statusCode === 429 ? 'Too many attempts. Please wait before trying again.'
      : error.upstreamCode === 'TWOFA_ENROLLMENT_REQUIRED'
        ? 'Your organisation requires an authenticator. Set it up with your sign-in provider first.'
        : 'Verification failed or expired. Check the code, or send a new one.'
    sendApiError(reply, error.statusCode, 'EXECUTOR_VERIFICATION_FAILED', message)
    return true
  }
  if (error instanceof UoaOrgRequestUnavailableError) {
    sendApiError(reply, 503, 'EXECUTOR_VERIFICATION_UNAVAILABLE',
      'Verification is temporarily unavailable. Try again shortly.')
    return true
  }
  return false
}

export const registerExecutorSsoVerificationRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  const sendCode = async (
    request: FastifyRequest, reply: FastifyReply, kind: ExecutorVerificationTarget['kind'], continuationId: string,
  ) => {
    const actorContext = deps.requireActorContext(request, reply)
    if (!actorContext || !deps.requireUserActor(actorContext, reply)) return reply
    const body = parseInput(
      ConfirmExecutorAccessChangeBodySchema.pick({ confirmationToken: true }), request.body, reply,
    )
    if (!body) return reply
    if (!await guardAuthRequest(deps.rateLimiter, rateLimitForRules(deps.config.api.rateLimit, 'stepUpIp'),
      request, reply, { account: rateLimitForRules(deps.config.api.rateLimit, 'stepUpAccount'),
        accountIdentity: actorContext.actor.actorId, auditContext: actorContext })) return reply
    try {
      return createApiResponse(await executorSsoVerification(
        deps.prisma, actorContext, { confirmationToken: body.confirmationToken, continuationId, kind },
        deps.uoaAssuranceResolver, deps.executorAuthorityTransport))
    } catch (error) {
      if (sendExecutorSsoError(reply, error)) return reply
      throw error
    }
  }

  app.post('/api/v1/executors/executor-access-changes/:accessChangeId/verification', (request, reply) =>
    sendCode(request, reply, 'access_change', routeParams(request.params, 'accessChangeId').accessChangeId))

  app.post('/api/v1/executors/executor-workspace-promotions/:promotionId/verification', (request, reply) =>
    sendCode(request, reply, 'workspace_promotion', routeParams(request.params, 'promotionId').promotionId))
}
