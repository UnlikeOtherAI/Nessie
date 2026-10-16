import type { FastifyReply, FastifyRequest } from 'fastify'
import { sendApiError } from './api.js'
import {
  admitApiRequest,
  type AuthenticatedRequestState,
  type RequestAdmissionDependencies,
} from '../services/request-admission.js'

/** Extract the HTTP bearer or browser WebSocket query token at the transport edge. */
export const getAuthorizationToken = (request: FastifyRequest): string | null => {
  const header = request.headers.authorization
  if (header) {
    const [scheme, token] = header.split(' ')
    if (scheme === 'Bearer' && token) return token
  }
  if (request.headers.upgrade?.toLowerCase() === 'websocket') {
    const query = request.query as { token?: unknown } | undefined
    if (query && typeof query.token === 'string' && query.token) return query.token
  }
  return null
}

/** Convert the domain admission result into Fastify request state and errors. */
export const createRequestAdmission = (deps: RequestAdmissionDependencies) =>
  async (request: FastifyRequest, reply: FastifyReply | null): Promise<AuthenticatedRequestState | null> => {
    const result = await admitApiRequest(getAuthorizationToken(request), deps)
    if (result.kind === 'refused') {
      if (reply) sendApiError(reply, result.status, result.code, result.message)
      return null
    }
    request.actorContext = result.state.actorContext
    return result.state
  }
