import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { Prisma } from '@prisma/client'
import { z } from 'zod'
import { SiteAgentChatInputSchema } from '@nessie/schemas'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { issueSiteAgentHostHandoff, redeemSiteAgentHostHandoff } from '../services/site-agent-host-handoff.js'
import { answerSiteAgent, type SiteAgentModelRefusal } from '../services/site-agent-chat.js'
import { loadSiteAgentAuthority } from '../services/site-agent-authority.js'
import { recordSiteAgentPage } from '../services/site-agent-observations.js'
import { findSiteAgentInstallation, siteAgentSurface } from '../services/site-agent-surface.js'
import { parseSiteAgentHostAuthorization } from '../services/site-agent-host-authority.js'
import { sendSiteAgentFailure, siteAgentServiceFor, type SiteAgentRouteDeps } from './site-agent-conversation.js'
import { registerSiteAgentHostHistoryRoutes } from './site-agent-host-history.js'
import type { RouteDeps } from './types.js'

const PUBLIC = { config: { public: true }, bodyLimit: 192 * 1024 } as const
const HANDOFF = { config: { public: true, cors: false }, bodyLimit: 16 * 1024 } as const
const Params = z.object({ publicId: z.string().uuid() }).strict()
const Assertion = z.object({ assertion: z.string().min(100).max(8192) }).strict()
const Page = z.object({ pageEpoch: z.string().uuid(), instanceId: z.string().uuid(),
  routeTemplate: z.literal('/') }).strict()
type Deps = SiteAgentRouteDeps & Pick<RouteDeps, 'siteAgentFrameOrigin' | 'siteAgentPilot'>

/** A product visitor receives no Nessie login, refresh family, ordinary API or teaching authority. */
export const registerSiteAgentHostRoutes = (app: FastifyInstance, deps: Deps): void => {
  app.post('/api/site-agent/host/:publicId/handoff', HANDOFF, async (request, reply) => {
    reply.header('Cache-Control', 'no-store')
    const params = parseInput(Params, request.params, reply, 'params')
    const body = parseInput(Assertion, request.body, reply)
    if (!params || !body) return reply
    try { return createApiResponse(await issueSiteAgentHostHandoff(deps.prisma,
      deps.humanAuthority, params.publicId, body.assertion)) }
    catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        return sendApiError(reply, 403, 'SITE_AGENT_SCOPE_REQUIRED', 'This handoff has already been used.')
      }
      return sendSiteAgentFailure(reply, error)
    }
  })
  const context = async (request: FastifyRequest, reply: FastifyReply) => {
    reply.header('Cache-Control', 'no-store')
    const params = parseInput(Params, request.params, reply, 'params')
    if (!params) return null
    if (!deps.siteAgentFrameOrigin || request.headers.origin !== deps.siteAgentFrameOrigin
      || !deps.isJsonContentType(request)) {
      sendApiError(reply, 403, 'ORIGIN_FORBIDDEN', 'Use the protected assistant frame.')
      return null
    }
    const host = request.headers['x-nessie-site-origin'], token = request.headers['x-nessie-site-handoff']
    const installation = await findSiteAgentInstallation(deps.prisma, { publicId: params.publicId })
    const surface = installation && typeof host === 'string' ? siteAgentSurface(deps, installation, host) : null
    if (!surface || typeof token !== 'string' || !parseSiteAgentHostAuthorization(installation?.hostAuthorization)?.enabled) {
      sendApiError(reply, 403, 'SITE_AGENT_SCOPE_REQUIRED', 'Site assistance could not verify this session.')
      return null
    }
    const actor = await redeemSiteAgentHostHandoff(deps.prisma, params.publicId, surface.config.hostOrigin,
      token, request.id)
    return { actor, service: { ...siteAgentServiceFor(deps, surface.pilot),
      onModelRefusal: (reason: SiteAgentModelRefusal) => request.log.info({
        siteAgentModelRefusal: reason, installationPublicId: params.publicId,
      }, 'site_agent.model_refused'),
    }, surface }
  }
  registerSiteAgentHostHistoryRoutes(app, context)
  const base = '/api/site-agent/host/:publicId'
  app.post(`${base}/config`, PUBLIC, async (request, reply) => {
    try {
      const ctx = await context(request, reply)
      if (!ctx) return reply
      await loadSiteAgentAuthority({ ...ctx.service, actor: ctx.actor })
      return createApiResponse({ ...ctx.surface.config, enabled: Boolean(ctx.service.modelClient), canTeach: false })
    } catch (error) { return sendSiteAgentFailure(reply, error) }
  })
  app.post(`${base}/page`, PUBLIC, async (request, reply) => {
    try {
      const ctx = await context(request, reply)
      if (!ctx) return reply
      const body = parseInput(Page, request.body, reply)
      if (!body) return reply
      const authority = await loadSiteAgentAuthority({ ...ctx.service, actor: ctx.actor })
      await recordSiteAgentPage(deps.prisma, { installationId: authority.installation.id, scope: authority.scope,
        page: { epoch: body.pageEpoch, instanceId: body.instanceId, routeTemplate: body.routeTemplate } })
      return createApiResponse({ pageEpoch: body.pageEpoch })
    } catch (error) { return sendSiteAgentFailure(reply, error) }
  })
  app.post(`${base}/chat`, PUBLIC, async (request, reply) => {
    try {
      const ctx = await context(request, reply)
      if (!ctx) return reply
      const body = parseInput(SiteAgentChatInputSchema, request.body, reply)
      if (!body) return reply
      if (body.page.routeTemplate !== '/' || body.progress?.some((step) =>
        step.fromRouteTemplate !== '/' || step.toRouteTemplate !== '/')) {
        return sendApiError(reply, 400, 'SITE_AGENT_ROUTE_UNSUPPORTED', 'Use the generic current-page surface.')
      }
      return createApiResponse(await answerSiteAgent(ctx.service, ctx.actor, body))
    } catch (error) { return sendSiteAgentFailure(reply, error) }
  })
}
