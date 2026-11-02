import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { z } from 'zod'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { loadSiteAgentAuthority } from '../services/site-agent-authority.js'
import { findSiteAgentInstallation, siteAgentSurface } from '../services/site-agent-surface.js'
import { registerSiteAgentConversationRoutes, sendSiteAgentFailure, siteAgentServiceFor,
  type SiteAgentRouteDeps } from './site-agent-conversation.js'
import type { authorizeUoaRequest } from '../services/uoa-request-authorization.js'
import type { RouteDeps } from './types.js'

import { registerSiteAgentHostRoutes } from './site-agent-host.js'

const Params = z.object({ publicId: z.string().uuid() }).strict()
const Bootstrap = z.object({ origin: z.string().min(1).max(255) }).strict()
const FrameOrigin = z.object({ origin: z.string().max(255).optional() }).strict()
const PUBLIC = { config: { public: true, cors: false } } as const
type Deps = SiteAgentRouteDeps & Pick<RouteDeps, 'siteAgentFrameOrigin' | 'siteAgentPilot'>
  & Partial<Pick<RouteDeps, 'teamHostBaseDomain'>>

/** This is public product configuration, never an identity, credential or merchant binding. */
export const registerSiteAgentEmbedRoutes = (
  app: FastifyInstance, deps: Deps, overrides: { authorize?: typeof authorizeUoaRequest } = {},
): void => {
  registerSiteAgentHostRoutes(app, deps)
  const installationFor = async (request: FastifyRequest, reply: FastifyReply, hostOrigin?: string) => {
    const params = parseInput(Params, request.params, reply, 'params')
    if (!params) return null
    if (!deps.siteAgentFrameOrigin) {
      sendApiError(reply, 503, 'SITE_AGENT_UNAVAILABLE', 'The site agent frame origin is not configured.')
      return null
    }
    const installation = await findSiteAgentInstallation(deps.prisma, { publicId: params.publicId })
    if (!installation) {
      sendApiError(reply, 404, 'SITE_AGENT_NOT_FOUND', 'Site agent not found.')
      return null
    }
    const surface = siteAgentSurface(deps, installation, hostOrigin)
    if (!surface) {
      sendApiError(reply, 403, 'ORIGIN_FORBIDDEN', 'The registered website origin is unavailable.')
      return null
    }
    return surface
  }
  app.get('/api/site-agent/installations/:publicId/bootstrap', PUBLIC, async (request, reply) => {
    reply.header('Cache-Control', 'no-store').header('Vary', 'Origin')
    const query = parseInput(Bootstrap, request.query, reply, 'query')
    if (!query) return reply
    const surface = await installationFor(request, reply, query.origin)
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
    const query = parseInput(FrameOrigin, request.query, reply, 'query')
    if (!query) return reply
    const surface = await installationFor(request, reply, query.origin || undefined)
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
    const query = parseInput(Bootstrap.partial(), request.query, reply, 'query')
    if (!query) return reply
    const surface = await installationFor(request, reply, query.origin)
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
      const origin = request.headers['x-nessie-site-origin']
      const surface = await installationFor(request, reply, typeof origin === 'string' ? origin : undefined)
      if (surface && request.headers['x-nessie-site-origin'] !== surface.config.hostOrigin) {
        sendApiError(reply, 403, 'ORIGIN_FORBIDDEN', 'The connected website registration changed.')
        return null
      }
      return surface ? { pilot: surface.pilot, requestOrigin: deps.siteAgentFrameOrigin ?? null,
        external: !surface.firstParty } : null
    } })
}
