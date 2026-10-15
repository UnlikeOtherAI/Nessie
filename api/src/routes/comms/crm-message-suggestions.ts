import { Prisma } from '@prisma/client'
import { createMcpSecretResolver } from '@nessie/mcp-manage'
import { teamScope } from '@nessie/team-admin'
import {
  CommsCrmSuggestionConfirmInputSchema,
  CommsCrmSuggestionDecisionInputSchema,
  CommsCrmSuggestionDecisionResponseSchema,
  CommsCrmSuggestionListResponseSchema,
} from '@nessie/schemas'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { z } from 'zod'

import { createApiResponse, parseInput, sendApiError } from '../../lib/api.js'
import { createSuggestionRecord, confirmSuggestionRecord } from '../../services/comms/crm-message-suggestion-actions.js'
import { enqueueConversationSuggestionReviews, listConversationSuggestions,
  suggestionConversation, suggestionView } from '../../services/comms/crm-message-suggestions.js'
import { createCrmRecordService } from '../../services/comms/crm-records/service.js'
import { CrmRecordError } from '../../services/comms/crm-records/provider.js'
import { deepCrmConnectionFor, sendCustomerProviderError } from './customer-read.js'
import { requireMailMutationRequest } from '../connected-mail.js'
import type { RouteDeps } from '../types.js'

const ConversationParams = z.object({ id: z.string().uuid() }).strict()
const SuggestionParams = z.object({ id: z.string().uuid() }).strict()

export const registerCommsCrmMessageSuggestionRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  const crm = createCrmRecordService({ prisma: deps.prisma,
    secretResolver: createMcpSecretResolver(deps.prisma, deps.encryptionKeyRing),
    deepCrm: deepCrmConnectionFor(deps), encryptionKeyRing: deps.encryptionKeyRing })
  const actorFor = (request: FastifyRequest, reply: FastifyReply, mutation: boolean) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)
      || (mutation && !requireMailMutationRequest(request, reply, deps))) return null
    return actor
  }
  const handleError = (reply: FastifyReply, error: unknown) => {
    if (error instanceof CrmRecordError) {
      return sendApiError(reply, error.status, error.code, error.code)
    }
    if (sendCustomerProviderError(reply, error)) return reply
    throw error
  }
  const publish = async (row: { organizationId: string; teamId: string; conversationId: string }) => {
    await deps.realtimeHub.publishWs([teamScope(row.organizationId, row.teamId)], {
      event: 'comms.updated', data: { conversationId: row.conversationId },
    }).catch((error: unknown) => app.log.warn({ error }, 'CRM suggestion update broadcast failed'))
  }
  const rowFor = async (actor: NonNullable<ReturnType<typeof actorFor>>, id: string) => {
    const row = await deps.prisma.commsCrmMessageSuggestion.findFirst({ where: {
      id, organizationId: actor.tenant.organizationId, teamId: actor.tenant.teamId,
    } })
    if (!row) return null
    const scope = await suggestionConversation(deps.prisma, actor, row.conversationId)
    return scope ? { row, scope } : null
  }
  const responseFor = async (actor: NonNullable<ReturnType<typeof actorFor>>,
    row: NonNullable<Awaited<ReturnType<typeof rowFor>>>['row']) => {
    const authority = await deps.prisma.commsCrmAuthority.findUnique({ where: {
      organizationId_teamId: { organizationId: row.organizationId, teamId: row.teamId },
    }, select: { provider: true } })
    const preference = row.contactId ? await deps.prisma.commsCrmSuggestionPreference.findUnique({
      where: { contactId_kind: { contactId: row.contactId, kind: row.kind } },
      select: { enabled: true },
    }) : null
    const canAlways = false
    return suggestionView(row, Boolean(authority), Boolean(preference?.enabled),
      canAlways && Boolean(row.contactId))
  }

  app.get('/api/comms/conversations/:id/crm-suggestions', async (request, reply) => {
    const actor = actorFor(request, reply, false)
    const params = parseInput(ConversationParams, request.params, reply, 'params')
    if (!actor || !params) return reply
    const scope = await suggestionConversation(deps.prisma, actor, params.id)
    if (!scope) return sendApiError(reply, 404, 'NOT_FOUND', 'Conversation not found')
    let reviewStatus: 'pending' | 'done' | 'deferred' = 'deferred'
    try { reviewStatus = await enqueueConversationSuggestionReviews(deps.prisma, actor, crm,
      params.id, scope.teamId) }
    catch (error) { app.log.warn({ error }, 'CRM message review could not be queued') }
    return createApiResponse(CommsCrmSuggestionListResponseSchema.parse({
      suggestions: await listConversationSuggestions(deps.prisma, actor, params.id, scope.teamId),
      reviewStatus,
    }))
  })

  app.post('/api/comms/crm-suggestions/:id/decision', async (request, reply) => {
    const actor = actorFor(request, reply, true)
    const params = parseInput(SuggestionParams, request.params, reply, 'params')
    const body = parseInput(CommsCrmSuggestionDecisionInputSchema, request.body, reply)
    if (!actor || !params || !body) return reply
    const found = await rowFor(actor, params.id)
    if (!found) return sendApiError(reply, 404, 'NOT_FOUND', 'Suggestion not found')
    if (found.row.status !== 'open') return sendApiError(reply, 409, 'CRM_SUGGESTION_DECIDED',
      'This suggestion has already been decided')
    if (body.action === 'always') {
      return sendApiError(reply, 409, 'CRM_AUTO_CREATE_UNAVAILABLE',
        'Automatic CRM creation needs a revocable team authorization')
    }
    if (body.action === 'cancel') {
      if (found.row.providerRecordId) return sendApiError(reply, 409, 'CRM_PARTIAL_CREATE',
        'A CRM record was already created; review it before cancelling')
      const changed = await deps.prisma.commsCrmMessageSuggestion.updateMany({ where: {
        id: found.row.id, status: 'open', providerRecordId: null,
      }, data: { status: 'cancelled', continuation: null,
        continuationStage: null, decidedByUserId: actor.actor.actorId, decidedAt: new Date() } })
      if (changed.count !== 1) return sendApiError(reply, 409, 'CRM_SUGGESTION_CHANGED',
        'This suggestion changed; review the latest card')
      const row = await deps.prisma.commsCrmMessageSuggestion.findUniqueOrThrow({ where: { id: found.row.id } })
      await publish(row)
      return createApiResponse(CommsCrmSuggestionDecisionResponseSchema.parse({
        state: 'done', suggestion: await responseFor(actor, row),
      }))
    }
    try {
      const result = await deps.prisma.$transaction(async (tx) => {
        await tx.$queryRaw(Prisma.sql`SELECT id FROM comms_crm_message_suggestions
          WHERE id = ${found.row.id}::uuid FOR UPDATE`)
        const current = await tx.commsCrmMessageSuggestion.findUniqueOrThrow({ where: { id: found.row.id } })
        if (current.status !== 'open') throw new CrmRecordError(409, 'CRM_SUGGESTION_DECIDED')
        return createSuggestionRecord(deps.prisma, crm, actor, current)
      }, { maxWait: 15_000, timeout: 120_000 })
      await publish(result.row)
      return createApiResponse(CommsCrmSuggestionDecisionResponseSchema.parse({
        state: result.state, suggestion: await responseFor(actor, result.row),
        ...(result.state === 'confirmation' ? { message: result.message,
          continuation: result.continuation } : {}),
      }))
    } catch (error) { return handleError(reply, error) }
  })

  app.post('/api/comms/crm-suggestions/:id/confirm', async (request, reply) => {
    const actor = actorFor(request, reply, true)
    const params = parseInput(SuggestionParams, request.params, reply, 'params')
    const body = parseInput(CommsCrmSuggestionConfirmInputSchema, request.body, reply)
    if (!actor || !params || !body) return reply
    const found = await rowFor(actor, params.id)
    if (!found) return sendApiError(reply, 404, 'NOT_FOUND', 'Suggestion not found')
    try {
      const result = await deps.prisma.$transaction(async (tx) => {
        await tx.$queryRaw(Prisma.sql`SELECT id FROM comms_crm_message_suggestions
          WHERE id = ${found.row.id}::uuid FOR UPDATE`)
        const current = await tx.commsCrmMessageSuggestion.findUniqueOrThrow({ where: { id: found.row.id } })
        if (current.status !== 'open') throw new CrmRecordError(409, 'CRM_SUGGESTION_DECIDED')
        return confirmSuggestionRecord(deps.prisma, crm, actor, current, body.continuation)
      }, { maxWait: 15_000, timeout: 120_000 })
      await publish(result.row)
      return createApiResponse(CommsCrmSuggestionDecisionResponseSchema.parse({
        state: result.state, suggestion: await responseFor(actor, result.row),
        ...(result.state === 'confirmation' ? { message: result.message,
          continuation: result.continuation } : {}),
      }))
    } catch (error) { return handleError(reply, error) }
  })
}
