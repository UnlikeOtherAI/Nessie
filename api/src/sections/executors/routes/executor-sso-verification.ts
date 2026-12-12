import type { FastifyInstance, FastifyReply } from 'fastify'
import { UoaOrgRequestRejectedError, UoaOrgRequestUnavailableError } from '@nessie/runtime'
import { z } from 'zod'

import { NonEmptyStringSchema } from '../../../platform/contracts.js'
import { createApiResponse, parseRequest, sendApiError } from '../../../platform/http.js'
import { guardAuthRequest, rateLimitForRules } from '../../../platform/rate-limit.js'
import { ConfirmExecutorAccessChangeBodySchema } from '../contracts/executors.js'
import type { ExecutorsSectionDeps } from '../deps.js'
import { executorSsoVerification } from '../services/executor-sso-verification.js'
import { sendExecutorError } from './executor-route-errors.js'

const AccessChangeParamsSchema = z.object({ accessChangeId: NonEmptyStringSchema })
const VerificationBodySchema = ConfirmExecutorAccessChangeBodySchema.pick({ confirmationToken: true })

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
    sendApiError(reply, 503, 'EXECUTOR_VERIFICATION_UNAVAILABLE', 'Verification is temporarily unavailable. Try again shortly.')
    return true
  }
  return false
}

export const registerExecutorSsoVerificationRoutes = (
  app: FastifyInstance,
  deps: ExecutorsSectionDeps,
): void => {
  app.post('/access-changes/:accessChangeId/verification', async (request, reply) => {
    const actorContext = deps.requireActorContext(request, reply)
    if (!actorContext || !deps.requireUserActor(actorContext, reply)) return reply
    const parsed = parseRequest(
      { body: VerificationBodySchema, params: AccessChangeParamsSchema },
      request,
      reply,
    )
    if (!parsed) return reply
    if (!await guardAuthRequest(deps.rateLimiter, rateLimitForRules(deps.config.api.rateLimit, 'stepUpIp'),
      request, reply, { account: rateLimitForRules(deps.config.api.rateLimit, 'stepUpAccount'),
        accountIdentity: actorContext.actor.actorId, auditContext: actorContext })) return reply
    const { accessChangeId } = parsed.params
    try {
      return createApiResponse(await executorSsoVerification(deps.prisma, actorContext, {
        ...parsed.body,
        accessChangeId,
      }))
    } catch (error) {
      if (sendExecutorSsoError(reply, error)) return reply
      throw error
    }
  })
}
