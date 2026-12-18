import type { FastifyInstance } from 'fastify'
import { MeResponseSchema } from '@nessie/schemas'
import { BootstrapModeResponseSchema } from '../contracts/auth.js'
import { createApiResponse, sendApiError } from '../lib/api.js'
import { buildMeResponse } from '../services/auth.js'
import { visitorCountry } from '../services/visitor-country.js'
import type { RouteDeps } from './types.js'

type AuthMeDeps = Pick<RouteDeps,
  'authenticateRequest' | 'getAuthorizationToken' | 'resolveBootstrapState' | 'prisma' | 'config' | 'uoaAssuranceResolver'>

/** A fresh selected context is required before publishing a content-capable Me DTO. */
export const registerAuthMeRoute = (app: FastifyInstance, deps: AuthMeDeps): void => {
  const { authenticateRequest, getAuthorizationToken, resolveBootstrapState, prisma, config } = deps
  app.get('/api/auth/me', { config: { public: true, sessionAuthority: 'organization', guest: true } }, async (request, reply) => {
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
    // Where this read comes from, for prefilling a choice such as a new organisation's billing region. Read
    // afresh on every call and never stored.
    const [me, detectedCountry] = await Promise.all([
      buildMeResponse(
        prisma, authenticatedState.user, authenticatedState.claims, config,
        { assuranceResolver: deps.uoaAssuranceResolver,
          admittedActor: authenticatedState.actorContext },
      ),
      visitorCountry(request.ip),
    ])
    return createApiResponse(MeResponseSchema.parse({ ...me, detectedCountry }))
  })
}
