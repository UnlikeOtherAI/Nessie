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
  const pilot = deps.siteAgentPilot ?? null
  const resolve = async (origin?: string) => {
    const installation = pilot && await findSiteAgentInstallation(deps.prisma, { id: pilot.installationId })
    const requestOrigin = installation && resolveSiteAgentHostOrigin(deps, installation, origin)
    return installation && requestOrigin ? {
      pilot: { installationId: installation.id, origin: installation.frontendOrigin }, requestOrigin, external: false,
    } : { pilot: null, requestOrigin: null, external: false }
  }
  registerSiteAgentConversationRoutes(app, deps, { prefix: '/api/site-agent', authorize: overrides.authorize,
    admitsNativeApps: true, resolve: (request) => resolve(request.headers.origin) })
  app.get('/api/site-agent/pilot', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return reply
    reply.header('Cache-Control', 'no-store')
    if (!pilot) return createApiResponse({ enabled: false, canTeach: false })
    const surface = await resolve(request.headers.origin)
    if (!surface.pilot) {
      return sendApiError(reply, 403, 'ORIGIN_FORBIDDEN', 'Use the configured Nessie application.')
    }
    try {
      const service = siteAgentServiceFor(deps, surface.pilot, overrides.authorize)
      const authority = await loadSiteAgentAuthority({ ...service, actor })
      const apiOrigin = deps.config.api.publicUrl ? new URL(deps.config.api.publicUrl).origin : pilot.origin
      return createApiResponse({ enabled: Boolean(service.modelClient), canTeach: authority.canTeach,
        installationPublicId: authority.installation.publicId, frameOrigin: pilot.origin, apiOrigin })
    } catch (error) { return sendSiteAgentFailure(reply, error) }
  })
}
