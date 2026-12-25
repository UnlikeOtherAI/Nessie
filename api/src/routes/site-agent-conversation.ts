import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { z } from 'zod'
import { isLedgerEndpoint, isCreditsExhaustedError, isRequesterIdentityRefusal,
  LedgerIdentityError } from '@nessie/runtime'
import { SiteAgentChatInputSchema, SiteAgentProcedureInputSchema } from '@nessie/schemas'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { loadSiteAgentAuthority, SiteAgentError } from '../services/site-agent-authority.js'
import { answerSiteAgent } from '../services/site-agent-chat.js'
import { recordSiteAgentPage } from '../services/site-agent-observations.js'
import { publishSiteAgentProcedure } from '../services/site-agent-procedures.js'
import type { SiteAgentPilotConfig } from '../services/site-agent-pilot-config.js'
import type { authorizeUoaRequest } from '../services/uoa-request-authorization.js'
import type { RouteDeps } from './types.js'

const Page = z.object({
  pageEpoch: z.string().uuid(), instanceId: z.string().uuid(), routeTemplate: z.string().max(255),
}).strict()
export type SiteAgentRouteDeps = Pick<RouteDeps, 'prisma' | 'sharedModelClient' | 'ledgerIdentity' | 'decisionClient'
  | 'config' | 'requireActorContext' | 'requireUserActor' | 'isJsonContentType'>
  & Partial<Pick<RouteDeps, 'humanAuthority' | 'siteAgentDecisionClient'>>
const STATUS = {
  SITE_AGENT_UNAVAILABLE: 503, SITE_AGENT_SCOPE_REQUIRED: 403, SITE_AGENT_TEACHER_REQUIRED: 403,
  SITE_AGENT_PAGE_CHANGED: 409, SITE_AGENT_RATE_LIMIT: 429, SITE_AGENT_MODEL_INVALID: 502,
  SITE_AGENT_ROUTE_UNSUPPORTED: 400, SITE_AGENT_ROUND_ABANDONED: 409,
} as const
export const sendSiteAgentFailure = (reply: FastifyReply, error: unknown) => {
  if (error instanceof SiteAgentError) return sendApiError(reply, STATUS[error.code], error.code, error.message)
  if (isCreditsExhaustedError(error)) return sendApiError(reply, 402, 'CREDITS_EXHAUSTED', 'The team needs credits.')
  if (isRequesterIdentityRefusal(error)) {
    return sendApiError(reply, 403, 'SITE_AGENT_SCOPE_REQUIRED', 'Sign in again to verify your team access.')
  }
  if (error instanceof LedgerIdentityError) {
    return sendApiError(reply, 503, 'SITE_AGENT_UNAVAILABLE', 'Team billing could not be verified. Please retry.')
  }
  throw error
}
export const siteAgentServiceFor = (deps: SiteAgentRouteDeps, pilot: SiteAgentPilotConfig | null,
  authorize?: typeof authorizeUoaRequest) => ({
  humanAuthority: deps.humanAuthority, prisma: deps.prisma, modelClient: deps.sharedModelClient,
  ledgerIdentity: deps.ledgerIdentity, pilot, siteAgentDecisionClient: deps.siteAgentDecisionClient ?? null,
  ledgerRouted: isLedgerEndpoint(deps.config.model.baseUrl), decisionClient: deps.decisionClient, authorize,
})

/**
 * The iOS and Android apps have no origin to send. A browser puts `Origin` on every POST and marks the
 * request with `Sec-Fetch-Site`, so a request with neither, that carries the bearer itself, is not a web
 * page borrowing somebody's session: nothing here is ever authenticated by a cookie.
 */
const isNativeAppRequest = ({ headers }: FastifyRequest): boolean => headers.origin === undefined
  && headers['sec-fetch-site'] === undefined && Boolean(headers.authorization?.startsWith('Bearer '))

/** Every surface enters the same authority, inference and publication paths. */
export const registerSiteAgentConversationRoutes = (app: FastifyInstance, deps: SiteAgentRouteDeps, input: {
  prefix: string; authorize?: typeof authorizeUoaRequest
  /** Only Nessie's own prefix. A website's assistant always runs in a browser. */
  admitsNativeApps?: boolean
  resolve: (request: FastifyRequest, reply: FastifyReply) => Promise<{
    pilot: SiteAgentPilotConfig | null; requestOrigin: string | null; external: boolean
  } | null>
}): void => {
  const context = async (request: FastifyRequest, reply: FastifyReply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return null
    const surface = await input.resolve(request, reply)
    if (!surface) return null
    const expectedCaller = request.headers.origin === surface.requestOrigin
      || (input.admitsNativeApps === true && isNativeAppRequest(request))
    if (!surface.requestOrigin || !expectedCaller) {
      sendApiError(reply, 403, 'ORIGIN_FORBIDDEN', 'Use the configured Nessie application.')
      return null
    }
    if (!deps.isJsonContentType(request)) {
      sendApiError(reply, 415, 'UNSUPPORTED_MEDIA_TYPE', 'Expected application/json')
      return null
    }
    reply.header('Cache-Control', 'no-store')
    return { actor, surface, service: siteAgentServiceFor(deps, surface.pilot, input.authorize) }
  }
  const checkExternalRoute = (external: boolean, routeTemplate: string) => {
    if (external && routeTemplate !== '/') {
      throw new SiteAgentError('SITE_AGENT_ROUTE_UNSUPPORTED', 'Use the generic current-page surface.')
    }
  }
  app.post(`${input.prefix}/page`, async (request, reply) => {
    try {
      const ctx = await context(request, reply)
      if (!ctx) return reply
      const body = parseInput(Page, request.body, reply)
      if (!body) return reply
      checkExternalRoute(ctx.surface.external, body.routeTemplate)
      const authority = await loadSiteAgentAuthority({ ...ctx.service, actor: ctx.actor })
      await recordSiteAgentPage(deps.prisma, { installationId: authority.installation.id,
        scope: authority.scope, page: { epoch: body.pageEpoch, routeTemplate: body.routeTemplate,
          instanceId: body.instanceId } })
      return createApiResponse({ pageEpoch: body.pageEpoch })
    } catch (error) { return sendSiteAgentFailure(reply, error) }
  })
  app.post(`${input.prefix}/chat`, { bodyLimit: 192 * 1024 }, async (request, reply) => {
    try {
      const ctx = await context(request, reply)
      if (!ctx) return reply
      const body = parseInput(SiteAgentChatInputSchema, request.body, reply)
      if (!body) return reply
      checkExternalRoute(ctx.surface.external, body.page.routeTemplate)
      for (const step of body.progress ?? []) {
        checkExternalRoute(ctx.surface.external, step.fromRouteTemplate)
        checkExternalRoute(ctx.surface.external, step.toRouteTemplate)
      }
      return createApiResponse(await answerSiteAgent(ctx.service, ctx.actor, body))
    } catch (error) { return sendSiteAgentFailure(reply, error) }
  })
  app.post(`${input.prefix}/procedures`, async (request, reply) => {
    try {
      const ctx = await context(request, reply)
      if (!ctx) return reply
      const body = parseInput(SiteAgentProcedureInputSchema, request.body, reply)
      if (!body) return reply
      checkExternalRoute(ctx.surface.external, body.page.routeTemplate)
      return createApiResponse(await publishSiteAgentProcedure({ ...ctx.service,
        onReviewDecision: (decision) => request.log.info({ requestId: ctx.actor.actionContext.requestId,
          siteAgentReview: decision }, 'site_agent.procedure_review'),
      }, ctx.actor, body))
    } catch (error) { return sendSiteAgentFailure(reply, error) }
  })
}
