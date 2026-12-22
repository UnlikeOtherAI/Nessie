import { createMcpSecretResolver, linkedDevInterrupt } from '@nessie/mcp-manage'
import { interruptPausedDevThreads } from '@nessie/executor-manage'
import type { FastifyInstance } from 'fastify'
import {
  exchangeExecutorSessionViews, readExecutorSessionView, listExecutorHostSessions,
  requestExecutorSessionAction, readExecutorSessionAction,
  changeExecutorSessionShare, publishExecutorSessionChanges,
  listExecutorSessionCatalog, readExecutorT3Catalog, readExecutorSessionTranscript,
} from '@nessie/executor-manage'
import {
  ExecutorSessionActionBodySchema, ExecutorSessionActionStatusSchema,
  ExecutorSessionViewExchangeSchema, ExecutorSessionViewOffersSchema, ExecutorSessionViewResponseSchema,
  ExecutorHostSessionListSchema, ExecutorSessionSharesSchema, PaginationParamsSchema,
  ExecutorSessionCatalogQuerySchema, ExecutorSessionCatalogSchema,
  ExecutorTranscriptCursorSchema, ExecutorTranscriptPageSchema,
} from '@nessie/schemas'
import { z } from 'zod'

import { isOtherCodingSessionsEnabled } from '@nessie/team-admin'
import { createApiResponse, parseInput } from '../lib/api.js'
import { sendExecutorError } from './executor-route-errors.js'
import type { RouteDeps } from './types.js'
import { prepareExecutorSessionRecipient, readExecutorSessionShares } from './executor-session-people.js'
import { T3CatalogQuerySchema, T3CatalogResultSchema } from '@nessie/schemas/t3-session/catalog'
import { resolvePublicOrigin } from '../lib/public-origin.js'
import { notifyExecutorStatus } from './executor-status-events.js'
import { recordAgentSteeringNotice } from '../services/dev-session-steering-notice.js'

const ParamsSchema = z.object({ executorId: z.string().uuid(), sessionId: z.string().uuid() }).strict()

export const registerExecutorSessionViewRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  app.get('/api/v1/executors/executor-sessions/catalog', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return reply
    const query = parseInput(ExecutorSessionCatalogQuerySchema, request.query, reply)
    if (!query) return reply
    reply.header('Cache-Control', 'no-store')
    try {
      const catalog = await listExecutorSessionCatalog(
        deps.prisma, actor, query, resolvePublicOrigin(request, deps.config),
        { otherSessions: await isOtherCodingSessionsEnabled() },
      )
      return createApiResponse(ExecutorSessionCatalogSchema.parse(catalog))
    } catch (error) {
      if (sendExecutorError(reply, error)) return reply
      throw error
    }
  })
  app.get('/api/v1/executors/:executorId/coding-sessions/:sessionId/transcript', async (request, reply) => {
    reply.header('Cache-Control', 'private, no-store')
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return reply
    const params = parseInput(ParamsSchema, request.params, reply)
    const query = parseInput(z.object({
      after: z.string().regex(/^\d{1,10}$/u).transform(Number).pipe(ExecutorTranscriptCursorSchema).optional(),
    }).strict(), request.query, reply)
    if (!params || !query) return reply
    try {
      const page = await readExecutorSessionTranscript(
        deps.prisma, deps.encryptionKeyRing, actor, params, query.after ?? 0,
      )
      return createApiResponse(ExecutorTranscriptPageSchema.parse(page))
    } catch (error) {
      if (sendExecutorError(reply, error)) return reply
      throw error
    }
  })
  app.get('/api/v1/executors/executor-sessions/catalog/t3', async (request, reply) => {
    reply.header('Cache-Control', 'private, no-store')
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return reply
    const query = parseInput(T3CatalogQuerySchema, request.query, reply)
    if (!query) return reply
    const controller = new AbortController()
    const abort = () => { controller.abort() }
    request.raw.once('aborted', abort)
    reply.raw.once('close', abort)
    if (request.raw.aborted || reply.raw.destroyed) abort()
    try {
      const result = await readExecutorT3Catalog({ prisma: deps.prisma, humanAuthority: deps.humanAuthority,
        encryptionKeyRing: deps.encryptionKeyRing, publicOrigin: resolvePublicOrigin(request, deps.config) },
      actor, query, controller.signal)
      return createApiResponse(T3CatalogResultSchema.parse(result))
    } finally { request.raw.off('aborted', abort); reply.raw.off('close', abort) }
  })
  app.get('/api/v1/executors/executor-sessions', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return reply
    const query = parseInput(PaginationParamsSchema.extend({
      executorId: z.string().uuid().optional(),
    }).strict(), request.query, reply)
    if (!query) return reply
    reply.header('Cache-Control', 'no-store')
    const page = await listExecutorHostSessions(deps.prisma, actor, query.executorId, query)
    return createApiResponse(ExecutorHostSessionListSchema.parse(page.data), page.meta)
  })
  const sharePath = '/api/v1/executors/:executorId/coding-sessions/:sessionId/shares'
  app.get(sharePath, async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return reply
    const params = parseInput(ParamsSchema, request.params, reply)
    if (!params) return reply
    reply.header('Cache-Control', 'no-store')
    try {
      return createApiResponse(ExecutorSessionSharesSchema.parse(
        await readExecutorSessionShares(deps, actor, params),
      ))
    } catch (error) {
      if (sendExecutorError(reply, error)) return reply
      throw error
    }
  })
  app.post(sharePath, async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return reply
    const params = parseInput(ParamsSchema, request.params, reply)
    const body = parseInput(z.object({ email: z.string().email().max(320) }).strict(), request.body, reply)
    if (!params || !body) return reply
    try {
      const { change, prepared } = await prepareExecutorSessionRecipient(deps, actor, params, body.email)
      await changeExecutorSessionShare(deps.prisma, actor, params, change, prepared)
      return createApiResponse({ success: true })
    } catch (error) {
      if (sendExecutorError(reply, error)) return reply
      throw error
    }
  })
  app.delete(sharePath + '/:userId', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return reply
    const params = parseInput(ParamsSchema.extend({ userId: z.string().uuid() }), request.params, reply)
    if (!params) return reply
    try {
      await changeExecutorSessionShare(deps.prisma, actor, {
        executorId: params.executorId, sessionId: params.sessionId,
      }, { removeUserId: params.userId })
      await notifyExecutorStatus(deps, request.log, params.executorId, actor.tenant.organizationId)
      return createApiResponse({ success: true })
    } catch (error) {
      if (sendExecutorError(reply, error)) return reply
      throw error
    }
  })
  app.get('/api/v1/executors/:executorId/coding-sessions/:sessionId/view', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return reply
    const params = parseInput(ParamsSchema, request.params, reply)
    if (!params) return reply
    reply.header('Cache-Control', 'no-store')
    const query = parseInput(z.object({ conversation: z.literal('1').optional() }).strict(), request.query, reply)
    if (!query) return reply
    try {
      const view = await readExecutorSessionView(deps.prisma, deps.encryptionKeyRing, actor, params)
      if (query.conversation === '1') return createApiResponse(ExecutorSessionViewResponseSchema.parse(view))
      const legacy = { screen: view.screen, session: view.session, online: view.online, canShare: view.canShare }
      return createApiResponse(ExecutorSessionViewResponseSchema
        .omit({ conversation: true, canInteract: true, executorLabel: true }).parse(legacy))
    } catch (error) {
      if (sendExecutorError(reply, error)) return reply
      throw error
    }
  })
  const actionPath = '/api/v1/executors/:executorId/coding-sessions/:sessionId/actions'
  app.post(actionPath, async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return reply
    const params = parseInput(ParamsSchema, request.params, reply)
    const body = parseInput(ExecutorSessionActionBodySchema, request.body, reply)
    if (!params || !body) return reply
    reply.header('Cache-Control', 'no-store')
    try {
      const status = await requestExecutorSessionAction(deps.prisma, deps.encryptionKeyRing, actor, params, body)
      if (body.message) {
        await recordAgentSteeringNotice(deps.prisma, {
          organizationId: actor.tenant.organizationId,
          teamId: actor.tenant.teamId,
          executorId: params.executorId,
          sessionId: params.sessionId,
          source: 'codex',
          steeredByUserId: actor.actor.actorId,
          message: body.message,
        }).catch(() => undefined)
      }
      return createApiResponse(ExecutorSessionActionStatusSchema.parse(status))
    } catch (error) {
      if (sendExecutorError(reply, error)) return reply
      throw error
    }
  })
  app.get(actionPath + '/:id', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return reply
    const params = parseInput(ParamsSchema.extend({ id: z.string().uuid() }), request.params, reply)
    if (!params) return reply
    reply.header('Cache-Control', 'no-store')
    try {
      return createApiResponse(ExecutorSessionActionStatusSchema.parse(
        await readExecutorSessionAction(deps.prisma, actor, {
          executorId: params.executorId, sessionId: params.sessionId,
        }, params.id),
      ))
    } catch (error) {
      if (sendExecutorError(reply, error)) return reply
      throw error
    }
  })
  app.post('/api/executor-daemon/session-views', {
    config: { public: true }, bodyLimit: 16 * 1024 * 1024,
  }, async (request, reply) => {
    const body = parseInput(ExecutorSessionViewExchangeSchema, request.body, reply)
    if (!body) return reply
    const query = parseInput(z.object({ transcript: z.literal('2').optional() }).strict(), request.query, reply)
    if (!query) return reply
    try {
      const offers = await exchangeExecutorSessionViews(deps.prisma, deps.encryptionKeyRing, body, new Date(),
        deps.humanAuthority, { transcriptV2: query.transcript === '2',
            onSessionChanges: (changes) => publishExecutorSessionChanges(deps.prisma, deps.realtimeHub, changes) })
      await interruptPausedDevThreads(deps.prisma, body.executorId, linkedDevInterrupt(deps.prisma,
        createMcpSecretResolver(deps.prisma, deps.encryptionKeyRing)), deps.humanAuthority)
      return createApiResponse(ExecutorSessionViewOffersSchema.parse(offers))
    } catch (error) {
      if (sendExecutorError(reply, error)) return reply
      throw error
    }
  })
}
