import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { z } from 'zod'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { loadSiteAgentAuthority } from '../services/site-agent-authority.js'
import { registerSiteAgentConversationRoutes, sendSiteAgentFailure, siteAgentServiceFor,
  type SiteAgentRouteDeps } from './site-agent-conversation.js'
import type { authorizeUoaRequest } from '../services/uoa-request-authorization.js'
import type { RouteDeps } from './types.js'

const Params = z.object({ publicId: z.string().uuid() }).strict()
const Bootstrap = z.object({ origin: z.string().min(1).max(255) }).strict()
const PUBLIC = { config: { public: true, cors: false } } as const
type Deps = SiteAgentRouteDeps & Pick<RouteDeps, 'siteAgentFrameOrigin' | 'siteAgentPilot'>

/** This is public product configuration, never an identity, credential or merchant binding. */
export const registerSiteAgentEmbedRoutes = (
  app: FastifyInstance, deps: Deps, overrides: { authorize?: typeof authorizeUoaRequest } = {},
): void => {
  const installationFor = async (request: FastifyRequest, reply: FastifyReply) => {
    const params = parseInput(Params, request.params, reply, 'params')
    if (!params) return null
    if (!deps.siteAgentFrameOrigin) {
      sendApiError(reply, 503, 'SITE_AGENT_UNAVAILABLE', 'The site agent frame origin is not configured.')
      return null
    }
    const installation = await deps.prisma.siteAgentInstallation.findFirst({ where: {
      publicId: params.publicId, deletedAt: null, state: 'draft', agent: { deletedAt: null },
    }, select: { id: true, publicId: true, frontendOrigin: true } })
    if (!installation) {
      sendApiError(reply, 404, 'SITE_AGENT_NOT_FOUND', 'Site agent not found.')
      return null
    }
    // Stored rows are still untrusted at an outbound header/frame boundary.
    let url: URL
    try { url = new URL(installation.frontendOrigin) } catch {
      sendApiError(reply, 403, 'ORIGIN_FORBIDDEN', 'The registered website origin is unavailable.')
      return null
    }
    if (url.origin !== installation.frontendOrigin || url.username || url.password || url.search || url.hash
      || (url.protocol !== 'https:' && !(deps.config.mode === 'local' && url.protocol === 'http:'
        && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)))) {
      sendApiError(reply, 403, 'ORIGIN_FORBIDDEN', 'The registered website origin is unavailable.')
      return null
    }
    return { installation, config: { installationPublicId: installation.publicId,
      hostOrigin: installation.frontendOrigin, frameOrigin: deps.siteAgentFrameOrigin,
      framePath: `/site-agent/embed/${installation.publicId}` },
    pilot: { installationId: installation.id, origin: installation.frontendOrigin } }
  }
  app.get('/api/site-agent/installations/:publicId/bootstrap', PUBLIC, async (request, reply) => {
    reply.header('Cache-Control', 'no-store').header('Vary', 'Origin')
    const query = parseInput(Bootstrap, request.query, reply, 'query')
    if (!query) return reply
    const surface = await installationFor(request, reply)
    if (!surface) return reply
    if (query.origin !== surface.config.hostOrigin
      || (request.headers.origin && request.headers.origin !== surface.config.hostOrigin
        && request.headers.origin !== deps.siteAgentFrameOrigin)) {
      return sendApiError(reply, 403, 'ORIGIN_FORBIDDEN', 'This website is not registered for this site agent.')
    }
    if (request.headers.origin) reply.header('Access-Control-Allow-Origin', request.headers.origin)
    return createApiResponse(surface.config)
  })
  // Nginx's internal auth_request consumes this only for the dedicated frame document.
  // The rest of the admin keeps frame-ancestors 'none' and X-Frame-Options DENY.
  app.get('/api/site-agent/frame-policy/:publicId', PUBLIC, async (request, reply) => {
    const surface = await installationFor(request, reply)
    if (!surface) return reply
    return reply.code(204).header('Cache-Control', 'no-store')
      .header('X-Nessie-Frame-Ancestor', surface.config.hostOrigin).send()
  })
  app.get('/api/site-agent/embed/:publicId/config', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return reply
    reply.header('Cache-Control', 'no-store')
    if (request.headers.origin && request.headers.origin !== deps.siteAgentFrameOrigin) {
      return sendApiError(reply, 403, 'ORIGIN_FORBIDDEN', 'Use the protected site agent frame.')
    }
    const surface = await installationFor(request, reply)
    if (!surface) return reply
    try {
      const service = siteAgentServiceFor(deps, surface.pilot, overrides.authorize)
      const authority = await loadSiteAgentAuthority({ ...service, actor })
      return createApiResponse({ ...surface.config, enabled: Boolean(service.modelClient),
        canTeach: authority.canTeach })
    } catch (error) { return sendSiteAgentFailure(reply, error) }
  })
  registerSiteAgentConversationRoutes(app, deps, { prefix: '/api/site-agent/embed/:publicId',
    authorize: overrides.authorize, resolve: async (request, reply) => {
      const surface = await installationFor(request, reply)
      if (surface && request.headers['x-nessie-site-origin'] !== surface.config.hostOrigin) {
        sendApiError(reply, 403, 'ORIGIN_FORBIDDEN', 'The connected website registration changed.')
        return null
      }
      const isConfiguredPilot = surface?.installation.id === deps.siteAgentPilot?.installationId
        && surface?.installation.frontendOrigin === deps.siteAgentFrameOrigin
      return surface ? { pilot: surface.pilot, requestOrigin: deps.siteAgentFrameOrigin ?? null,
        external: !isConfiguredPilot } : null
    } })
}
