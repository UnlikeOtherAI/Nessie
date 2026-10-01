import type { NessieConfig } from '@nessie/config'
import type { FastifyReply, FastifyRequest } from 'fastify'
import type { PrismaClient } from '@prisma/client'
import type {
  AuthorizedActionContext,
  MeResponse,
} from '@nessie/schemas'

import { freshTeamAuthority, withTeamAuthority, TeamAdmissionError, type TeamAdmission,
  type TeamAdmissionDependencies } from '@nessie/runtime'

import type { SessionTokenClaims } from '../auth/session.js'
import { sendApiError } from '../lib/api.js'
import { buildAdmittedMeResponse } from './admitted-me-response.js'
import { createActorContextFromClaims } from './auth.js'
import { createSessionTeamAdmission } from './session-team-admission.js'

export type AuthenticatedRequestState = {
  actorContext: AuthorizedActionContext
  claims: SessionTokenClaims
  authority: TeamAdmission
  readMe: () => Promise<MeResponse>
}

type RequestAdmissionDependencies = {
  authSecret: string
  config: NessieConfig
  getAuthorizationToken: (request: FastifyRequest) => string | null
  prisma: PrismaClient
  admissionDependencies?: Omit<TeamAdmissionDependencies<string>, 'resolveAuthority' | 'confirmLiveAuthority'>
}

/**
 * Reads a bearer from the normal header, or from a WebSocket upgrade query
 * where browsers cannot set request headers.
 */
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

/** An API request retains its original JWT, SID and generation through every continuation. */
export const createRequestAdmission = (deps: RequestAdmissionDependencies) => {
  const admit = createSessionTeamAdmission(deps.authSecret, deps.admissionDependencies)
  const originals = new WeakMap<FastifyRequest, { token: string; state: AuthenticatedRequestState }>()
  return async (
    request: FastifyRequest,
    reply: FastifyReply | null,
  ): Promise<AuthenticatedRequestState | null> => {
    const reject = (status: number, code: string, message: string): null => {
      if (reply) sendApiError(reply, status, code, message)
      return null
    }
    const token = deps.getAuthorizationToken(request)
    if (!token) return reject(401, 'AUTH_REQUIRED', 'Missing or invalid authorization header')
    const original = originals.get(request)
    if (original && original.token !== token) return reject(401, 'TOKEN_REVOKED', 'Session has changed')
    try {
      if (original) {
        const current = await withTeamAuthority(original.state.authority, freshTeamAuthority)
        original.state.actorContext.actor.roles = current.organizationRole ? [current.organizationRole] : []
        return original.state
      }
      const { authority, claims } = await admit(token)
      const project = await withTeamAuthority(authority, async () => await deps.prisma.project.findFirst({
        where: { id: claims.proj, organizationId: authority.scope.organizationId,
          teamId: authority.scope.teamId, deletedAt: null }, select: { id: true },
      }))
      if (!project) return reject(401, 'TOKEN_REVOKED', 'Session context is no longer available')
      const actorContext = createActorContextFromClaims(claims)
      actorContext.actor.roles = authority.organizationRole ? [authority.organizationRole] : []
      if (authority.uoaIdentity) {
        actorContext.actionContext.uoaIdentity = authority.uoaIdentity
        actorContext.actionContext.uoaTeamRoles = authority.teamRole
          ? { [authority.uoaIdentity.teamId]: authority.teamRole } : {}
      }
      request.actorContext = actorContext
      const state: AuthenticatedRequestState = { authority, actorContext, claims,
        readMe: () => withTeamAuthority(authority, () => buildAdmittedMeResponse(
          deps.prisma, claims, deps.config, deps.admissionDependencies,
        )),
      }
      originals.set(request, { token, state })
      return state
    } catch (error) {
      if (error instanceof TeamAdmissionError && error.code === 'AUTHORITY_UNAVAILABLE') {
        return reject(503, 'UOA_AUTHORIZATION_UNAVAILABLE', 'UnlikeOtherAI could not verify your access. Please retry.')
      }
      return reject(401, 'TOKEN_REVOKED', 'The original session is no longer active')
    }
  }
}
