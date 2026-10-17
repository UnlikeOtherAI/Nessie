import type { FastifyReply, FastifyRequest } from 'fastify'
import { sendApiError } from './api.js'
import {
  admitApiRequest,
  type AuthenticatedRequestState,
  type RequestAdmissionDependencies,
  type RequestAdmissionResult,
} from '../services/request-admission.js'

const statusForAdmissionFailure = (code: Exclude<RequestAdmissionResult, { kind: 'authenticated' }>['code']): number => {
  switch (code) {
    case 'AUTH_REQUIRED':
    case 'TOKEN_EXPIRED':
    case 'TOKEN_INVALID':
    case 'USER_NOT_FOUND':
    case 'TOKEN_REVOKED':
      return 401
    case 'UOA_AUTHORIZATION_UNAVAILABLE':
      return 503
    case 'UOA_SELECTED_TEAM_REQUIRED':
      return 403
    case 'ORGANIZATION_ACCESS_REQUIRED':
    case 'ACCOUNT_DEACTIVATED':
    case 'ORGANIZATION_MEMBERSHIP_REQUIRED':
    case 'UOA_ACCESS_REVOKED':
      return 403
  }
}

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
    const result = await admitApiRequest(getAuthorizationToken(request), deps, {
      authority: request.routeOptions.config.sessionAuthority === 'organization' ? 'organization' : 'selected-team',
      reuseUoaRead: request.routeOptions.config.reuseUoaRead === true,
      method: request.method,
      websocket: request.headers.upgrade?.toLowerCase() === 'websocket',
    })
    if (result.kind === 'refused') {
      if (reply) sendApiError(reply, statusForAdmissionFailure(result.code), result.code, result.message)
      return null
    }
    request.actorContext = result.state.actorContext
    request.uoaTeamIds = result.state.uoaTeamIds
    request.uoaOrganizationId = result.state.uoaOrganizationId
    return result.state
  }
