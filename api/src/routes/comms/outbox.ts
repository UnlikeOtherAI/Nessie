import {
  OutboxItemListSchema,
  OutboxItemRevisionSchema,
  OutboxItemScheduleSchema,
  OutboxItemSchema,
  OutboxItemSendBackSchema,
  OutboxItemSendSchema,
  OutboxItemUpdateSchema,
  OutboxListQuerySchema,
  OutboxRequestSchema,
  OutboxSummarySchema,
  SalesRulesSchema, SalesStageListSchema,
  type AuthorizedActionContext,
} from '@nessie/schemas'
import {
  SelectedTeamManagementError,
  listOutboxItems,
  OutboxError,
  outboxRequestView,
  outboxSummary,
  restoreOutboxItem,
  skipOutboxItem,
  unscheduleOutboxItem,
  updateOutboxItemMessage,
  type CommsSmsRuntime,
  type OutboxScope,
} from '@nessie/team-admin'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { outboxTrackingSettings } from '../../services/comms/outbox-tracking.js'
import { salesLifecycleSettings } from '../../services/comms/sales-lifecycle.js'
import { z } from 'zod'
import { registerOutboxHistory } from './outbox-history.js'

import { createApiResponse, parseInput, sendApiError } from '../../lib/api.js'
import { resolveCommsConversationScope } from '../../services/comms/conversation-query.js'
import { outboxItemViews, readOutboxItem, scheduleOutboxItemSend, sendOutboxItemNow } from '../../services/comms/outbox.js'
import { sendOutboxItemBack } from '../../services/comms/outbox-send-back.js'
import { requireMailMutationRequest } from '../connected-mail.js'
import type { RouteDeps } from '../types.js'

/**
 * Clients › Outbox (docs/standards/clients-outbox.md). Every route answers the
 * team the caller has selected, while they are a live member of it, and only
 * the items they may read there; another team's item answers as a missing
 * one. Every change is a person's, from a permitted browser origin, against
 * the revision they saw.
 */

const ROOT = '/api/comms/outbox'
const IdParams = z.object({ id: z.string().uuid() }).strict()

export const registerCommsOutboxRoutes = (app: FastifyInstance, deps: RouteDeps, sms: CommsSmsRuntime | null) => {
  const outboxDeps = { ...deps, sms }
  const actorFor = (request: FastifyRequest, reply: FastifyReply): AuthorizedActionContext | null => {
    const actor = deps.requireActorContext(request, reply)
    return actor && deps.requireUserActor(actor, reply) ? actor : null
  }
  const mutatorFor = (request: FastifyRequest, reply: FastifyReply) => {
    const actor = actorFor(request, reply)
    return actor && requireMailMutationRequest(request, reply, deps) ? actor : null
  }
  const scopeFor = async (actor: AuthorizedActionContext, reply: FastifyReply): Promise<OutboxScope | null> => {
    const scope = await resolveCommsConversationScope(deps.prisma, actor)
    const teamId = scope?.teamIds[0]
    if (!scope || !teamId) {
      sendApiError(reply, 404, 'NOT_FOUND', 'Team not found')
      return null
    }
    return { organizationId: scope.organizationId, teamId, userId: scope.actorUserId }
  }
  const fail = (reply: FastifyReply, error: unknown): FastifyReply => {
    if (error instanceof SelectedTeamManagementError) {
      return sendApiError(reply, error.status, error.code, 'Team access unavailable')
    }
    if (error instanceof OutboxError) {
      return sendApiError(reply, error.status, error.code, error.message, undefined, error.details)
    }
    throw error
  }

  registerOutboxHistory(app, deps, actorFor, scopeFor)

  app.get(`${ROOT}/tracking`, async (request, reply) => {
    const actor = actorFor(request, reply)
    if (!actor) return reply
    try {
      if (!await scopeFor(actor, reply)) return reply
      return createApiResponse(await outboxTrackingSettings(deps, actor))
    } catch (error) { return fail(reply, error) }
  })

  app.get(`${ROOT}/lifecycle`, async (request, reply) => {
    const actor = actorFor(request, reply)
    if (!actor) return reply
    try { return createApiResponse(SalesRulesSchema.parse(await salesLifecycleSettings(deps, actor))) }
    catch (error) { return fail(reply, error) }
  })
  app.patch(`${ROOT}/lifecycle`, async (request, reply) => {
    const actor = mutatorFor(request, reply)
    const changes = actor && parseInput(z.object({ version: z.number().int().nonnegative(),
      stages: SalesStageListSchema }).strict(), request.body, reply)
    if (!actor || !changes) return reply
    try { return createApiResponse(SalesRulesSchema.parse(await salesLifecycleSettings(deps, actor, changes))) }
    catch (error) { return fail(reply, error) }
  })

  app.patch(`${ROOT}/tracking`, async (request, reply) => {
    const actor = mutatorFor(request, reply)
    const body = actor && parseInput(z.object({ enabled: z.boolean() }).strict(), request.body, reply)
    if (!actor || !body) return reply
    try {
      if (!await scopeFor(actor, reply)) return reply
      return createApiResponse(await outboxTrackingSettings(deps, actor, body.enabled))
    } catch (error) { return fail(reply, error) }
  })

  app.get(`${ROOT}/summary`, async (request, reply) => {
    const actor = actorFor(request, reply)
    const scope = actor && await scopeFor(actor, reply)
    if (!scope) return reply
    return createApiResponse(OutboxSummarySchema.parse(await outboxSummary(deps.prisma, scope)))
  })

  app.get(`${ROOT}/items`, async (request, reply) => {
    const actor = actorFor(request, reply)
    const query = actor && parseInput(OutboxListQuerySchema, request.query ?? {}, reply, 'query')
    const scope = actor && query && await scopeFor(actor, reply)
    if (!actor || !query || !scope) return reply
    const { rows, truncated } = await listOutboxItems(deps.prisma, scope, query)
    return createApiResponse(OutboxItemListSchema.parse({ items: await outboxItemViews(deps, actor, scope, rows),
      truncated }))
  })

  app.get(`${ROOT}/items/:id`, async (request, reply) => {
    const actor = actorFor(request, reply)
    const params = actor && parseInput(IdParams, request.params, reply, 'params')
    const scope = actor && params && await scopeFor(actor, reply)
    if (!actor || !params || !scope) return reply
    try {
      return createApiResponse(OutboxItemSchema.parse(await readOutboxItem(deps, actor, scope, params.id)))
    } catch (error) { return fail(reply, error) }
  })

  app.get(`${ROOT}/requests/:id`, async (request, reply) => {
    const actor = actorFor(request, reply)
    const params = actor && parseInput(IdParams, request.params, reply, 'params')
    const scope = actor && params && await scopeFor(actor, reply)
    if (!actor || !params || !scope) return reply
    try {
      return createApiResponse(OutboxRequestSchema.parse(await outboxRequestView(deps.prisma, scope, params.id)))
    } catch (error) { return fail(reply, error) }
  })

  app.patch(`${ROOT}/items/:id`, async (request, reply) => {
    const actor = mutatorFor(request, reply)
    const params = actor && parseInput(IdParams, request.params, reply, 'params')
    const body = params && parseInput(OutboxItemUpdateSchema, request.body, reply)
    const scope = actor && body && await scopeFor(actor, reply)
    if (!actor || !params || !body || !scope) return reply
    try {
      await deps.prisma.$transaction((tx) => updateOutboxItemMessage(tx, scope, params.id, body))
      return createApiResponse(OutboxItemSchema.parse(await readOutboxItem(deps, actor, scope, params.id)))
    } catch (error) { return fail(reply, error) }
  })

  app.post(`${ROOT}/items/:id/send`, async (request, reply) => {
    const actor = mutatorFor(request, reply)
    const params = actor && parseInput(IdParams, request.params, reply, 'params')
    const body = params && parseInput(OutboxItemSendSchema, request.body, reply)
    const scope = actor && body && await scopeFor(actor, reply)
    if (!actor || !params || !body || !scope) return reply
    try {
      return createApiResponse(OutboxItemSchema.parse(await sendOutboxItemNow(outboxDeps, actor, scope, params.id,
        body)))
    } catch (error) { return fail(reply, error) }
  })

  app.post(`${ROOT}/items/:id/schedule`, async (request, reply) => {
    const actor = mutatorFor(request, reply)
    const params = actor && parseInput(IdParams, request.params, reply, 'params')
    const body = params && parseInput(OutboxItemScheduleSchema, request.body, reply)
    const scope = actor && body && await scopeFor(actor, reply)
    if (!actor || !params || !body || !scope) return reply
    try {
      return createApiResponse(OutboxItemSchema.parse(await scheduleOutboxItemSend(outboxDeps, actor, scope,
        params.id, body)))
    } catch (error) { return fail(reply, error) }
  })

  app.post(`${ROOT}/items/:id/send-back`, async (request, reply) => {
    const actor = mutatorFor(request, reply)
    const params = actor && parseInput(IdParams, request.params, reply, 'params')
    const body = params && parseInput(OutboxItemSendBackSchema, request.body, reply)
    const scope = actor && body && await scopeFor(actor, reply)
    if (!actor || !params || !body || !scope) return reply
    try {
      return createApiResponse(OutboxItemSchema.parse(await sendOutboxItemBack(outboxDeps, actor, scope, params.id,
        body)))
    } catch (error) { return fail(reply, error) }
  })

  const answers = {
    restore: restoreOutboxItem,
    skip: skipOutboxItem,
    unschedule: unscheduleOutboxItem,
  } as const
  for (const [action, answer] of Object.entries(answers)) {
    app.post(`${ROOT}/items/:id/${action}`, async (request, reply) => {
      const actor = mutatorFor(request, reply)
      const params = actor && parseInput(IdParams, request.params, reply, 'params')
      const body = params && parseInput(OutboxItemRevisionSchema, request.body, reply)
      const scope = actor && body && await scopeFor(actor, reply)
      if (!actor || !params || !body || !scope) return reply
      try {
        await deps.prisma.$transaction((tx) => answer(tx, scope, params.id, body.expectedRevision))
        return createApiResponse(OutboxItemSchema.parse(await readOutboxItem(deps, actor, scope, params.id)))
      } catch (error) { return fail(reply, error) }
    })
  }
}
