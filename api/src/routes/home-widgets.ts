import {
  HomeWidgetContentQuerySchema, HomeWidgetDesignBodySchema, HomeWidgetFeedBodySchema, HomeWidgetFeedSchema,
  HomeWidgetPreviewBodySchema,
} from '@nessie/schemas'
import { attributionFromActorContext, completeLedgerAttribution } from '@nessie/runtime'
import { generateLedgerImage } from '@nessie/team-admin'
import type { FastifyInstance, FastifyReply } from 'fastify'
import { z } from 'zod'

import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { captureApiFault } from '../lib/api-faults.js'
import { BILLING_ACCESS_PAUSED_MESSAGE } from '../lib/billing-access-hook.js'
import { routeParams } from '../lib/request-input.js'
import { buildStreamCorsHeaders } from '../lib/server-context.js'
import type { McpToolContexts } from '../mcp/tool-contexts.js'
import { resolveDesignerModel } from '../services/designer.js'
import { resolveDesignerOutputTokens } from '../services/designer-output-capacity.js'
import { streamHomeWidgetDesigner } from '../services/home-widgets/designer.js'
import { endHomeWidgetFeeds, openHomeWidgetFeed, registerHomeWidgetFeed, storedHomeWidgetSources,
} from '../services/home-widgets/feed.js'
import { createHomeWidgetReader } from '../services/home-widgets/reader.js'
import { homeWidgetStarters } from '../services/home-widgets/starters.js'
import type { RouteDeps } from './types.js'

const PICTURE_TIMEOUT_MS = 150_000
/** Two designs with pictures fit; the document limits in the schema are the real bound. */
const BODY_LIMIT = 512 * 1024

const goneSignal = (reply: FastifyReply): AbortSignal => {
  const gone = new AbortController()
  reply.raw.once('close', () => { if (!reply.raw.writableEnded) gone.abort() })
  return gone.signal
}

/** Home Screen widgets for iPhone and iPad (docs/standards/home-widgets.md). */
export const registerHomeWidgetRoutes = (app: FastifyInstance, deps: RouteDeps, contexts: McpToolContexts): void => {
  const { prisma, requireActorContext, requireUserActor, config, ledgerIdentity, sharedModelClient } = deps
  const reader = createHomeWidgetReader(deps, contexts)
  const clockOf = (timeZone: string, userId: string) => ({ now: new Date(), timeZone, userId })

  app.get('/api/v1/integrations/home-widgets/starters', async (request, reply) => {
    const actor = requireActorContext(request, reply)
    if (!actor || !requireUserActor(actor, reply)) return reply
    const query = parseInput(z.object({ language: z.string().min(2).max(20).default('en') }), request.query, reply, 'query')
    if (!query) return reply
    return createApiResponse(homeWidgetStarters(query.language))
  })

  app.post('/api/v1/integrations/home-widgets/preview', { bodyLimit: BODY_LIMIT }, async (request, reply) => {
    const actor = requireActorContext(request, reply)
    if (!actor || !requireUserActor(actor, reply)) return reply
    const body = parseInput(HomeWidgetPreviewBodySchema, request.body, reply)
    if (!body) return reply
    const context = reader.contextFor(request, actor, async () => actor, goneSignal(reply))
    reply.header('cache-control', 'private, no-store')
    const { content } = await reader.read(context, body.data, clockOf(body.timeZone, actor.actor.actorId))
    return createApiResponse(content)
  })

  app.post('/api/v1/integrations/home-widgets/design', { bodyLimit: BODY_LIMIT }, async (request, reply) => {
    const actor = requireActorContext(request, reply)
    if (!actor || !requireUserActor(actor, reply)) return reply
    const body = parseInput(HomeWidgetDesignBodySchema, request.body, reply)
    if (!body) return reply
    if (!sharedModelClient) {
      return sendApiError(reply, 500, 'MODEL_CLIENT_NOT_CONFIGURED', 'Model client not configured')
    }
    const model = resolveDesignerModel(sharedModelClient)
    const maxOutputTokens = await resolveDesignerOutputTokens({
      actorContext: actor, config: config.model, ledgerIdentity, model, modelClient: sharedModelClient,
    })
    await streamHomeWidgetDesigner(reply, body, {
      reader,
      context: reader.contextFor(request, actor, async () => actor, goneSignal(reply)),
      clock: clockOf(body.timeZone, actor.actor.actorId),
      modelClient: sharedModelClient,
      usageContext: { actorContext: actor, ledgerIdentity, model, modelProvider: config.model.provider, prisma,
        ...(maxOutputTokens === undefined ? {} : { maxOutputTokens }), systemComponent: 'home-widget-designer' },
      drawPicture: async (scene) => {
        try {
          return { ok: true, jpeg: await generateLedgerImage({
            config: config.model, ledgerIdentity, timeoutMs: PICTURE_TIMEOUT_MS,
            output: { format: 'jpeg', compression: 82, size: '1536x1024' },
            prompt: `A background for a small phone widget. No words, letters, numbers, logos, frames or interface. ${scene}`,
            usage: completeLedgerAttribution(attributionFromActorContext(actor, { systemComponent: 'home-widget-picture' })),
          }) }
        } catch (error) {
          captureApiFault(error, 'home-widgets', 'picture_failed', request)
          return { ok: false, reason: 'The picture could not be painted right now.' }
        }
      },
    }, buildStreamCorsHeaders({
      origin: request.headers.origin, allowedOrigins: deps.allowedCorsOrigins, mode: config.mode,
      teamHostBaseDomain: deps.teamHostBaseDomain,
    }))
    return reply
  })

  app.put('/api/v1/integrations/home-widgets/feed', { bodyLimit: BODY_LIMIT }, async (request, reply) => {
    const actor = requireActorContext(request, reply)
    if (!actor || !requireUserActor(actor, reply)) return reply
    const body = parseInput(HomeWidgetFeedBodySchema, request.body, reply)
    if (!body) return reply
    const { organizationId, projectId, teamId } = actor.tenant
    const { sessionId, uoaIdentity } = actor.actionContext
    const user = await prisma.user.findUnique({ where: { id: actor.actor.actorId }, select: { tokenVersion: true } })
    if (!sessionId || !user) return sendApiError(reply, 401, 'AUTH_REQUIRED', 'Sign in to use Home Screen widgets.')
    if (!teamId || !projectId) return sendApiError(reply, 400, 'TEAM_REQUIRED', 'Select a team first.')
    const registered = await registerHomeWidgetFeed(prisma, { ...body, userId: actor.actor.actorId, organizationId,
      projectId, teamId, sessionId, tokenVersion: user.tokenVersion, uoaIdentity }, deps.authorizeUoa)
    if (!registered.ok) {
      return sendApiError(reply, registered.code === 'UOA_AUTHORIZATION_UNAVAILABLE' ? 503 : 403, registered.code,
        'Widgets could not be connected to this team.')
    }
    reply.header('cache-control', 'private, no-store')
    return createApiResponse(HomeWidgetFeedSchema.parse({ key: registered.key,
      expiresAt: registered.expiresAt.toISOString() }))
  })

  app.delete('/api/v1/integrations/home-widgets/feed/:installationId', async (request, reply) => {
    const actor = requireActorContext(request, reply)
    if (!actor || !requireUserActor(actor, reply)) return reply
    const params = parseInput(z.object({ installationId: z.string().uuid() }), request.params, reply, 'params')
    if (!params) return reply
    await endHomeWidgetFeeds(prisma, { userId: actor.actor.actorId, organizationId: actor.tenant.organizationId,
      installationId: params.installationId })
    return reply.code(204).send()
  })

  // Public to the session gate only: the feed's own key is checked first thing, and opens nothing else.
  app.get('/api/v1/integrations/home-widgets/feed/widgets/:widgetId', { config: { public: true } },
    async (request, reply) => {
      reply.header('cache-control', 'private, no-store')
      const query = parseInput(HomeWidgetContentQuerySchema, request.query, reply, 'query')
      if (!query) return reply
      const access = await openHomeWidgetFeed(prisma, request.headers.authorization, deps.authorizeUoa)
      if (!access.ok) {
        return sendApiError(reply, access.code === 'UOA_AUTHORIZATION_UNAVAILABLE' ? 503 : 401, access.code,
          'Open Nessie to update this widget.')
      }
      const { actorContext, feed } = access
      if (app.checkBillingAccess && !await app.checkBillingAccess(actorContext, request.log)) {
        return sendApiError(reply, 402, 'BILLING_ACCESS_REQUIRED', BILLING_ACCESS_PAUSED_MESSAGE)
      }
      const { widgetId } = routeParams(request.params, 'widgetId')
      const sources = storedHomeWidgetSources(feed, widgetId)
      if (!sources) return sendApiError(reply, 404, 'NOT_FOUND', 'Open Nessie to update this widget.')
      const readmit = async () => {
        const again = await openHomeWidgetFeed(prisma, request.headers.authorization, deps.authorizeUoa)
        return again.ok ? again.actorContext : null
      }
      const context = reader.contextFor(request, actorContext, readmit, goneSignal(reply))
      return createApiResponse((await reader.read(context, sources, clockOf(query.timeZone, feed.userId))).content)
    })
}
