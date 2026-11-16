import type { FastifyInstance } from 'fastify'
import { MeResponseSchema } from '@nessie/schemas'
import { BootstrapModeResponseSchema } from '../contracts/auth.js'
import { createApiResponse, sendApiError } from '../lib/api.js'
import { buildMeResponse } from '../services/auth.js'
import { visitorCountry } from '../services/visitor-country.js'
import type { AuthorizedActionContext } from '@nessie/schemas'
import type { UoaOrgMeRequestScope } from '@nessie/runtime'
import type { AuthenticatedRequestState } from '../services/request-admission.js'
import type { RouteDeps } from './types.js'

type AuthMeDeps = Pick<RouteDeps,
  'authenticateRequest' | 'getAuthorizationToken' | 'resolveBootstrapState' | 'prisma' | 'config' | 'uoaAssuranceResolver'>

export const readAuthMe = async (deps: AuthMeDeps, input: {
  actor: AuthorizedActionContext; uoaReadScope?: UoaOrgMeRequestScope
  authenticatedState: AuthenticatedRequestState; ip: string
}) => {
  const state = input.authenticatedState
  const me = await buildMeResponse(deps.prisma, state.user, state.claims, deps.config,
    { assuranceResolver: deps.uoaAssuranceResolver, admittedActor: input.actor, uoaReadScope: input.uoaReadScope })
  const detectedCountry = await visitorCountry(input.ip)
  return MeResponseSchema.parse({ ...me, detectedCountry })
}

/** A fresh selected context is required before publishing a content-capable Me DTO. */
export const registerAuthMeRoute = (app: FastifyInstance, deps: AuthMeDeps): void => {
  const { authenticateRequest, getAuthorizationToken, resolveBootstrapState } = deps
  app.get('/api/auth/me', { config: { public: true, sessionAuthority: 'organization' } }, async (request, reply) => {
    const token = getAuthorizationToken(request)
    if (!token) {
      const state = await resolveBootstrapState()
      if (state) {
        return createApiResponse(BootstrapModeResponseSchema.parse({
          bootstrapMode: true,
          bootstrapUrl: '/bootstrap',
        }))
      }
      sendApiError(reply, 401, 'AUTH_REQUIRED', 'Authentication required')
      return reply
    }
    const authenticatedState = await authenticateRequest(request, reply)
    if (!authenticatedState) return reply
    if (authenticatedState.authority === 'organization' && !authenticatedState.selectedTeamAdmitted) {
      return sendApiError(reply, 401, 'REFRESH_REAUTH_REQUIRED', 'Renew your session to verify your current team access.')
    }
    return createApiResponse(await readAuthMe(deps, { actor: authenticatedState.actorContext,
      authenticatedState, ip: request.ip }))
  })
}
