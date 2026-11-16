import type { AuthorizedActionContext } from '@nessie/schemas'
import type { UoaOrgMeRequestScope } from '@nessie/runtime'
import type { FastifyInstance } from 'fastify'
import { createApiResponse, sendApiError } from '../lib/api.js'
import { loadSiteAgentAuthority } from '../services/site-agent-authority.js'
import { findSiteAgentInstallation, resolveSiteAgentHostOrigin } from '../services/site-agent-surface.js'
import type { authorizeUoaRequest } from '../services/uoa-request-authorization.js'
import { registerSiteAgentConversationRoutes, sendSiteAgentFailure, siteAgentServiceFor,
  type SiteAgentRouteDeps } from './site-agent-conversation.js'
import type { RouteDeps } from './types.js'

export const registerSiteAgentPilotRoutes = (
  app: FastifyInstance, deps: SiteAgentRouteDeps & Pick<RouteDeps, 'siteAgentPilot'>
    & Partial<Pick<RouteDeps, 'teamHostBaseDomain'>>,
  overrides: { authorize?: typeof authorizeUoaRequest } = {},
): void => {
  registerSiteAgentConversationRoutes(app, deps, { prefix: '/api/site-agent', authorize: overrides.authorize,
    resolve: (request) => resolvePilotSurface(deps, request.headers.origin) })
  app.get('/api/site-agent/pilot', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return reply
    reply.header('Cache-Control', 'no-store')
    try {
      return createApiResponse(await readSiteAgentPilot(deps, { actor, origin: request.headers.origin }, overrides))
    } catch (error) {
      if (error instanceof SiteAgentPilotOriginError) {
        return sendApiError(reply, 403, 'ORIGIN_FORBIDDEN', 'Use the configured Nessie application.')
      }
      return sendSiteAgentFailure(reply, error)
    }
  })
}

type SiteAgentPilotReadDeps = SiteAgentRouteDeps & Pick<RouteDeps, 'siteAgentPilot'>
  & Partial<Pick<RouteDeps, 'teamHostBaseDomain'>>
export class SiteAgentPilotOriginError extends Error {}

const resolvePilotSurface = async (deps: SiteAgentPilotReadDeps, origin?: string) => {
  const pilot = deps.siteAgentPilot ?? null
  const installation = pilot && await findSiteAgentInstallation(deps.prisma, { id: pilot.installationId })
  const requestOrigin = installation && resolveSiteAgentHostOrigin(deps, installation, origin)
  return installation && requestOrigin ? {
    pilot: { installationId: installation.id, origin: installation.frontendOrigin }, requestOrigin, external: false,
  } : { pilot: null, requestOrigin: null, external: false }
}

export const readSiteAgentPilot = async (deps: SiteAgentPilotReadDeps,
  input: { actor: AuthorizedActionContext; uoaReadScope?: UoaOrgMeRequestScope; origin?: string },
  overrides: { authorize?: typeof authorizeUoaRequest } = {},
) => {
  const pilot = deps.siteAgentPilot ?? null
  if (!pilot) return { enabled: false, canTeach: false }
  const surface = await resolvePilotSurface(deps, input.origin)
  if (!surface.pilot) throw new SiteAgentPilotOriginError()
  const service = siteAgentServiceFor(deps, surface.pilot, overrides.authorize)
  const authority = await loadSiteAgentAuthority({ ...service, actor: input.actor, uoaReadScope: input.uoaReadScope })
  const apiOrigin = deps.config.api.publicUrl ? new URL(deps.config.api.publicUrl).origin : pilot.origin
  return { enabled: Boolean(service.modelClient), canTeach: authority.canTeach,
    installationPublicId: authority.installation.publicId, frameOrigin: pilot.origin, apiOrigin }
}
