import type { FastifyInstance, FastifyReply } from 'fastify'
import { z } from 'zod'
import { prepareActorHumanAuthority } from '@nessie/runtime'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { T3ExecutionIssuerListQuerySchema, T3ExecutionIssuerEnrollmentInputSchema,
  T3ExecutionIssuerApproveInputSchema } from '@nessie/schemas/t3-session/execution-issuer'
import { createT3ExecutionIssuerEnrollment, readT3ExecutionIssuerEnrollment,
  startT3ExecutionIssuerVerification, approveT3ExecutionIssuerEnrollment, revokeT3ExecutionIssuerEnrollment,
  listT3ExecutionIssuerOffers, listT3ExecutionIssuerEnrollments } from '@nessie/executor-manage'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { resolvePublicOrigin } from '../lib/public-origin.js'
import { sendExecutorError } from './executor-route-errors.js'
import { sendT3EnvironmentError } from './t3-environment-directory.js'
import { rateLimitForRules } from '../services/rate-limit-rules.js'
import { guardAuthRequest } from './auth-rate-limit.js'
import type { RouteDeps } from './types.js'

const Params = z.object({ enrollmentId: z.string().regex(/^[a-f0-9]{64}$/u) }).strict()
const path = '/api/v1/executors/t3/execution/issuer-enrollments'

const sendError = (reply: FastifyReply, error: unknown) => {
  if (sendT3EnvironmentError(reply, error) || sendExecutorError(reply, error)) return reply
  throw error
}

async function currentActor(deps: RouteDeps, actor: AuthorizedActionContext, reply: FastifyReply) {
  const prepared = await prepareActorHumanAuthority(deps.humanAuthority, actor, { fresh: true })
  if (prepared.decision.status === 'unavailable') {
    sendApiError(reply, 503, 'T3_EXECUTION_AUTHORITY_UNAVAILABLE', 'Current identity authority is unavailable.')
    return null
  }
  if (!prepared.actorContext) {
    sendApiError(reply, 403, 'SCOPE_ENTITLEMENT_DENIED', 'Current admission required.')
    return null
  }
  return prepared.actorContext
}

/** Interactive enrollment of an execution-purpose key. These routes are not
 * tool actions: native owner proof and current UOA assurance are both required
 * by the canonical producer before a candidate key can issue execution proof.
 */
export function registerT3ExecutionIssuerRoutes(app: FastifyInstance, deps: RouteDeps): void {
  for (const resource of ['issuer-offers', 'issuer-enrollments'] as const) {
    app.get('/api/v1/executors/t3/execution/' + resource, async (request, reply) => {
      reply.header('Cache-Control', 'no-store')
      const actor = deps.requireActorContext(request, reply)
      if (!actor || !deps.requireUserActor(actor, reply)) return reply
      const query = parseInput(T3ExecutionIssuerListQuerySchema, request.query, reply)
      if (!query) return reply
      try {
        const current = await currentActor(deps, actor, reply)
        if (!current) return reply
        const result = resource === 'issuer-offers'
          ? await listT3ExecutionIssuerOffers(deps.prisma, current, query.executorId,
            resolvePublicOrigin(request, deps.config))
          : await listT3ExecutionIssuerEnrollments(deps.prisma, current, query.executorId)
        return createApiResponse(result)
      } catch (error) { return sendError(reply, error) }
    })
  }
  app.post(path, { bodyLimit: 4096 }, async (request, reply) => {
    reply.header('Cache-Control', 'no-store')
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return reply
    const input = parseInput(T3ExecutionIssuerEnrollmentInputSchema, request.body, reply)
    if (!input) return reply
    try {
      const current = await currentActor(deps, actor, reply)
      if (!current) return reply
      return createApiResponse(await createT3ExecutionIssuerEnrollment(deps.prisma, current,
        input, resolvePublicOrigin(request, deps.config)))
    } catch (error) { return sendError(reply, error) }
  })
  for (const method of ['GET', 'DELETE'] as const) app.route({ method, url: path + '/:enrollmentId',
    handler: async (request, reply) => {
      reply.header('Cache-Control', 'no-store')
      const actor = deps.requireActorContext(request, reply)
      if (!actor || !deps.requireUserActor(actor, reply)) return reply
      const params = parseInput(Params, request.params, reply)
      if (!params) return reply
      try {
        const current = await currentActor(deps, actor, reply)
        if (!current) return reply
        const operation = method === 'GET' ? readT3ExecutionIssuerEnrollment : revokeT3ExecutionIssuerEnrollment
        return createApiResponse(await operation(deps.prisma, current, params.enrollmentId))
      } catch (error) { return sendError(reply, error) }
    },
  })
  for (const action of ['verification', 'approve'] as const) {
    app.post(path + '/:enrollmentId/' + action, { bodyLimit: 16_384 }, async (request, reply) => {
      reply.header('Cache-Control', 'no-store')
      const actor = deps.requireActorContext(request, reply)
      if (!actor || !deps.requireUserActor(actor, reply)) return reply
      if (actor.actionContext.agentCredentialId || !actor.actionContext.uoaIdentity) {
        return sendApiError(reply, 403, 'SCOPE_ENTITLEMENT_DENIED', 'Interactive UOA approval required.')
      }
      const params = parseInput(Params, request.params, reply)
      if (!params) return reply
      const input = action === 'approve' ? parseInput(T3ExecutionIssuerApproveInputSchema, request.body, reply) : null
      if (action === 'approve' && !input) return reply
      if (!await guardAuthRequest(deps.rateLimiter, rateLimitForRules(deps.config.api.rateLimit, 'stepUpIp'),
        request, reply, { account: rateLimitForRules(deps.config.api.rateLimit, 'stepUpAccount'),
          accountIdentity: actor.actor.actorId, auditContext: actor })) return reply
      try {
        const current = await currentActor(deps, actor, reply)
        if (!current) return reply
        if (action === 'verification') return createApiResponse(await startT3ExecutionIssuerVerification(
          deps.prisma, current, params.enrollmentId, deps.uoaAssuranceResolver))
        if (!input) return reply
        return createApiResponse(await approveT3ExecutionIssuerEnrollment(deps.prisma, current,
          params.enrollmentId, input, deps.uoaAssuranceResolver))
      } catch (error) { return sendError(reply, error) }
    })
  }
}
