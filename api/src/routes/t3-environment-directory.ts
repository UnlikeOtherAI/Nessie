import type { FastifyInstance, FastifyReply } from 'fastify'
import { listT3Environments, readT3Environment, T3EnvironmentError } from '@nessie/executor-manage'
import { z } from 'zod'
import { parseInput, sendApiError } from '../lib/api.js'
import { resolvePublicOrigin } from '../lib/public-origin.js'
import type { RouteDeps } from './types.js'

export const T3EnvironmentRouteParams = z.object({ routeKey: z.string().min(1) }).strict()

export const sendT3EnvironmentError = (reply: FastifyReply, error: unknown): boolean => {
  if (!(error instanceof T3EnvironmentError)) return false
  const status = error.code === 'T3_ENVIRONMENT_NOT_FOUND' ? 404
    : error.code === 'T3_ENVIRONMENT_SOURCE_MISMATCH' || error.code === 'T3_ENVIRONMENT_PROOF_MISMATCH' ? 400
    : error.code === 'T3_ENVIRONMENT_AUTHORITY_CHANGED' ? 403
    : error.code === 'T3_ENVIRONMENT_SCOPE_DENIED' ? 403
    : ['T3_ENVIRONMENT_CREDENTIAL_INVALID', 'T3_ENVIRONMENT_CREDENTIAL_REVOKED',
      'T3_ENVIRONMENT_CREDENTIAL_CONSUMED', 'T3_ENVIRONMENT_PROOF_REPLAY'].includes(error.code) ? 401
    : error.code === 'T3_ENVIRONMENT_SOURCE_CONFLICT' ? 409 : 503
  sendApiError(reply, status, error.code, error.message)
  return true
}

/** Nessie discovery uses the canonical executor index; it is not the T3 product relay. */
export const registerT3EnvironmentDirectoryRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  app.get('/api/v1/executors/t3/environments', async (request, reply) => {
    reply.header('Cache-Control', 'no-store')
    const actor = deps.requireActorContext(request, reply)
    if (!actor) return reply
    if (!parseInput(z.object({}).strict(), request.query, reply)) return reply
    try {
      return await listT3Environments(deps.prisma, actor, resolvePublicOrigin(request, deps.config))
    } catch (error) {
      if (sendT3EnvironmentError(reply, error)) return reply
      throw error
    }
  })
  app.get('/api/v1/executors/t3/environments/:routeKey', async (request, reply) => {
    reply.header('Cache-Control', 'no-store')
    const actor = deps.requireActorContext(request, reply)
    if (!actor) return reply
    const params = parseInput(T3EnvironmentRouteParams, request.params, reply)
    if (!params) return reply
    try {
      return await readT3Environment(deps.prisma, actor, resolvePublicOrigin(request, deps.config), params.routeKey)
    } catch (error) {
      if (sendT3EnvironmentError(reply, error)) return reply
      throw error
    }
  })
}
