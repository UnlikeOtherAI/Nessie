import type { FastifyReply, FastifyRequest } from 'fastify'
import type { AuthorizedActionContext } from '@nessie/schemas'
import {
  DeepTestApiError,
  UoaOrgRequestRejectedError,
  UoaOrgRequestUnavailableError,
} from '@nessie/runtime'

import { sendApiError } from '../../lib/api.js'
import { DeepTestServiceError, type DeepTestServiceDeps } from '../../services/deeptest-access.js'
import { deepTestServiceDeps } from '../../services/deeptest-deps.js'
import type { RouteDeps } from '../types.js'

export const DEEPTEST_API = '/api/v1/integrations/deeptest'

const handleDeepTestError = (reply: FastifyReply, error: unknown): FastifyReply => {
  if (error instanceof DeepTestServiceError) {
    return sendApiError(reply, error.statusCode, error.code, error.message)
  }
  if (error instanceof UoaOrgRequestRejectedError) {
    return sendApiError(
      reply,
      error.statusCode,
      error.upstreamCode ?? 'UOA_REQUEST_REJECTED',
      error.message,
    )
  }
  if (error instanceof UoaOrgRequestUnavailableError) {
    return sendApiError(reply, 503, 'UOA_UNAVAILABLE', error.message)
  }
  if (error instanceof DeepTestApiError) {
    const status = error.statusCode >= 400 && error.statusCode < 500 ? error.statusCode : 503
    return sendApiError(reply, status, `DEEPTEST_${error.upstreamCode.toUpperCase()}`, error.message)
  }
  throw error
}

export const serviceDeps = (deps: RouteDeps, actorContext: AuthorizedActionContext): DeepTestServiceDeps =>
  deepTestServiceDeps({ ...deps, realtime: deps.realtimeHub }, actorContext)

type DeepTestCall = {
  actorContext: AuthorizedActionContext
  reply: FastifyReply
  request: FastifyRequest
  service: DeepTestServiceDeps
}

/** A route for a signed-in person, whose refusals come back in this API's own shape. */
export const deepTestRoute = (deps: RouteDeps, work: (call: DeepTestCall) => Promise<unknown>) =>
  async (request: FastifyRequest, reply: FastifyReply) => {
    const actorContext = deps.requireActorContext(request, reply)
    if (!actorContext || !deps.requireUserActor(actorContext, reply)) return reply
    try {
      return await work({ actorContext, reply, request, service: serviceDeps(deps, actorContext) })
    } catch (error) {
      return handleDeepTestError(reply, error)
    }
  }
