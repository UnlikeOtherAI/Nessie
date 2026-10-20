import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { isLedgerEndpoint, isCreditsExhaustedError, isRequesterIdentityRefusal,
  LedgerIdentityError } from '@nessie/runtime'
import { SiteAgentChatInputSchema, SiteAgentProcedureInputSchema } from '@nessie/schemas'

import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { loadSiteAgentAuthority, SiteAgentError } from '../services/site-agent-authority.js'
import { answerSiteAgent } from '../services/site-agent-chat.js'
import { recordSiteAgentPage } from '../services/site-agent-observations.js'
import { publishSiteAgentProcedure } from '../services/site-agent-procedures.js'
import type { authorizeUoaRequest } from '../services/uoa-request-authorization.js'
import type { RouteDeps } from './types.js'

const Page = z.object({
  pageEpoch: z.string().uuid(), instanceId: z.string().uuid(), routeTemplate: z.string().max(255),
}).strict()
type Deps = Pick<RouteDeps, 'prisma' | 'sharedModelClient' | 'ledgerIdentity' | 'decisionClient'
  | 'siteAgentPilot' | 'config' | 'requireActorContext' | 'requireUserActor' | 'isJsonContentType'>
const STATUS = {
  SITE_AGENT_UNAVAILABLE: 503, SITE_AGENT_SCOPE_REQUIRED: 403, SITE_AGENT_TEACHER_REQUIRED: 403,
  SITE_AGENT_PAGE_CHANGED: 409, SITE_AGENT_RATE_LIMIT: 429, SITE_AGENT_MODEL_INVALID: 502,
  SITE_AGENT_ROUTE_UNSUPPORTED: 400,
} as const

/** First-party browser surface only. No partner credential, payer parameter or general agent tool context. */
export const registerSiteAgentPilotRoutes = (
  app: FastifyInstance, deps: Deps, overrides: { authorize?: typeof authorizeUoaRequest } = {},
): void => {
  const service = { prisma: deps.prisma, modelClient: deps.sharedModelClient,
    ledgerIdentity: deps.ledgerIdentity, pilot: deps.siteAgentPilot ?? null,
    ledgerRouted: isLedgerEndpoint(deps.config.model.baseUrl), decisionClient: deps.decisionClient,
    authorize: overrides.authorize }
  const actorFor = (request: Parameters<typeof deps.requireActorContext>[0],
    reply: Parameters<typeof deps.requireActorContext>[1], mutation = false) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return null
    if ((mutation || request.headers.origin) && request.headers.origin !== deps.siteAgentPilot?.origin) {
      sendApiError(reply, 403, 'ORIGIN_FORBIDDEN', 'Use the configured Nessie application.')
      return null
    }
    if (mutation && !deps.isJsonContentType(request)) {
      sendApiError(reply, 415, 'UNSUPPORTED_MEDIA_TYPE', 'Expected application/json')
      return null
    }
    reply.header('Cache-Control', 'no-store')
    return actor
  }
  const failed = (reply: Parameters<typeof sendApiError>[0], error: unknown) => {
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
  app.get('/api/site-agent/pilot', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return reply
    reply.header('Cache-Control', 'no-store')
    if (!service.pilot) return createApiResponse({ enabled: false, canTeach: false })
    if (!actorFor(request, reply)) return reply
    try {
      const authority = await loadSiteAgentAuthority({ ...service, actor })
      return createApiResponse({ enabled: Boolean(service.modelClient), canTeach: authority.canTeach })
    } catch (error) { return failed(reply, error) }
  })
  app.post('/api/site-agent/page', async (request, reply) => {
    const actor = actorFor(request, reply, true)
    if (!actor) return reply
    const input = parseInput(Page, request.body, reply)
    if (!input) return reply
    try {
      const authority = await loadSiteAgentAuthority({ ...service, actor })
      await recordSiteAgentPage(deps.prisma, { installationId: authority.installation.id,
        scope: authority.scope, page: { epoch: input.pageEpoch, routeTemplate: input.routeTemplate,
          instanceId: input.instanceId } })
      return createApiResponse({ pageEpoch: input.pageEpoch })
    } catch (error) { return failed(reply, error) }
  })
  app.post('/api/site-agent/chat', { bodyLimit: 192 * 1024 }, async (request, reply) => {
    const actor = actorFor(request, reply, true)
    if (!actor) return reply
    const input = parseInput(SiteAgentChatInputSchema, request.body, reply)
    if (!input) return reply
    try { return createApiResponse(await answerSiteAgent(service, actor, input)) }
    catch (error) { return failed(reply, error) }
  })
  app.post('/api/site-agent/procedures', async (request, reply) => {
    const actor = actorFor(request, reply, true)
    if (!actor) return reply
    const input = parseInput(SiteAgentProcedureInputSchema, request.body, reply)
    if (!input) return reply
    try { return createApiResponse(await publishSiteAgentProcedure(service, actor, input)) }
    catch (error) { return failed(reply, error) }
  })
}
