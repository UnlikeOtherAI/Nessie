import { createMcpSecretResolver } from '@nessie/mcp-manage'
import { commsConversationAudience } from '@nessie/team-admin'
import {
  CommsCrmSuggestionConfirmInputSchema,
  CommsCrmSuggestionDecisionInputSchema,
  CommsCrmSuggestionDecisionResponseSchema,
  CommsCrmSuggestionListResponseSchema,
  CommsCrmSuggestionReconcileInputSchema,
  CommsCrmSuggestionRetryInputSchema,
} from '@nessie/schemas'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { z } from 'zod'

import { createApiResponse, parseInput, sendApiError } from '../../lib/api.js'
import { reconcileSuggestionRecord } from '../../services/comms/crm-message-suggestion-actions.js'
import { confirmCrmMessageSuggestion, CrmSuggestionDecisionError,
  decideCrmMessageSuggestion } from '../../services/comms/crm-message-suggestion-decisions.js'
import { enqueueConversationSuggestionReviews, listConversationSuggestions,
  suggestionActionReason, suggestionConversation,
  suggestionView } from '../../services/comms/crm-message-suggestions.js'
import { createCrmRecordService } from '../../services/comms/crm-records/service.js'
import { createCrmRelationService } from '../../services/comms/crm-records/relations.js'
import { createCrmAuthorityAccess } from '../../services/comms/crm-records/access.js'
import { loadVisibleCustomerAuthority } from '../../services/comms/customer-authority-access.js'
import { CrmRecordError } from '../../services/comms/crm-records/provider.js'
import { deepCrmConnectionFor, sendCustomerProviderError } from './customer-read.js'
import { requireMailMutationRequest } from '../connected-mail.js'
import type { RouteDeps } from '../types.js'

const ConversationParams = z.object({ id: z.string().uuid() }).strict()
const SuggestionParams = z.object({ id: z.string().uuid() }).strict()

export const registerCommsCrmMessageSuggestionRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  const crmDeps = { prisma: deps.prisma,
    secretResolver: createMcpSecretResolver(deps.prisma, deps.encryptionKeyRing),
    deepCrm: deepCrmConnectionFor(deps), encryptionKeyRing: deps.encryptionKeyRing }
  const crm = createCrmRecordService(crmDeps)
  const profile = { relations: createCrmRelationService(crmDeps), access: createCrmAuthorityAccess(crmDeps) }
  const actorFor = (request: FastifyRequest, reply: FastifyReply, mutation: boolean) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)
      || (mutation && !requireMailMutationRequest(request, reply, deps))) return null
    return actor
  }
  const handleError = (reply: FastifyReply, error: unknown) => {
    if (error instanceof CrmSuggestionDecisionError) {
      return sendApiError(reply, error.status, error.code, error.message)
    }
    if (error instanceof CrmRecordError) {
      return sendApiError(reply, error.status, error.code, error.code)
    }
    if (sendCustomerProviderError(reply, error)) return reply
    throw error
  }
  const publish = async (row: { organizationId: string; teamId: string; conversationId: string }) => {
    await deps.realtimeHub.publishWs([await commsConversationAudience(deps.prisma, row)], {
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
    const configured = await deps.prisma.commsCrmAuthority.findUnique({ where: {
      organizationId_teamId: { organizationId: row.organizationId, teamId: row.teamId },
    }, select: { id: true, provider: true, connectionRef: true,
      providerAccountId: true, profileModel: true } })
    const authority = await loadVisibleCustomerAuthority(deps.prisma, actor, row.teamId)
    const scope = await suggestionConversation(deps.prisma, actor, row.conversationId)
    const canManage = Boolean(scope?.access.permissions.canManage)
    const reason = suggestionActionReason(row, configured, Boolean(authority) && canManage)
    return suggestionView(row, canManage && Boolean(authority) && !['needs_target', 'unsupported', 'crm_changed']
      .includes(reason ?? ''),
      reason, actor.actor.actorId, canManage)
  }

  app.get('/api/comms/conversations/:id/crm-suggestions', async (request, reply) => {
    const actor = actorFor(request, reply, false)
    const params = parseInput(ConversationParams, request.params, reply, 'params')
    if (!actor || !params) return reply
    const scope = await suggestionConversation(deps.prisma, actor, params.id)
    if (!scope) return sendApiError(reply, 404, 'NOT_FOUND', 'Conversation not found')
    let reviewStatus: 'pending' | 'done' | 'deferred' = 'deferred'
    try { reviewStatus = await enqueueConversationSuggestionReviews(deps.prisma, actor, crm, profile,
      params.id, scope.teamId) }
    catch (error) { app.log.warn({ error }, 'CRM message review could not be queued') }
    return createApiResponse(CommsCrmSuggestionListResponseSchema.parse({
      suggestions: await listConversationSuggestions(deps.prisma, actor, crm, params.id, scope.teamId),
      reviewStatus,
    }))
  })
  app.post('/api/comms/conversations/:id/crm-suggestions/retry', async (request, reply) => {
    const actor = actorFor(request, reply, true)
    const params = parseInput(ConversationParams, request.params, reply, 'params')
    const body = parseInput(CommsCrmSuggestionRetryInputSchema, request.body ?? {}, reply)
    if (!actor || !params || !body) return reply
    const scope = await suggestionConversation(deps.prisma, actor, params.id)
    if (!scope) return sendApiError(reply, 404, 'NOT_FOUND', 'Conversation not found')
    const reviewStatus = await enqueueConversationSuggestionReviews(deps.prisma, actor, crm, profile,
      params.id, scope.teamId, true, body.messageId)
    return createApiResponse(CommsCrmSuggestionListResponseSchema.parse({
      suggestions: await listConversationSuggestions(deps.prisma, actor, crm, params.id, scope.teamId),
      reviewStatus,
    }))
  })

  app.post('/api/comms/crm-suggestions/:id/decision', async (request, reply) => {
    const actor = actorFor(request, reply, true)
    const params = parseInput(SuggestionParams, request.params, reply, 'params')
    const body = parseInput(CommsCrmSuggestionDecisionInputSchema, request.body, reply)
    if (!actor || !params || !body) return reply
    try {
      return createApiResponse(await decideCrmMessageSuggestion({ prisma: deps.prisma, crm, publish },
        actor, params.id, body))
    } catch (error) { return handleError(reply, error) }
  })

  app.post('/api/comms/crm-suggestions/:id/confirm', async (request, reply) => {
    const actor = actorFor(request, reply, true)
    const params = parseInput(SuggestionParams, request.params, reply, 'params')
    const body = parseInput(CommsCrmSuggestionConfirmInputSchema, request.body, reply)
    if (!actor || !params || !body) return reply
    try {
      return createApiResponse(await confirmCrmMessageSuggestion({ prisma: deps.prisma, crm, publish },
        actor, params.id, body.continuation))
    } catch (error) { return handleError(reply, error) }
  })

  app.post('/api/comms/crm-suggestions/:id/reconcile', async (request, reply) => {
    const actor = actorFor(request, reply, true)
    const params = parseInput(SuggestionParams, request.params, reply, 'params')
    const body = parseInput(CommsCrmSuggestionReconcileInputSchema, request.body, reply)
    if (!actor || !params || !body) return reply
    const found = await rowFor(actor, params.id)
    if (!found) return sendApiError(reply, 404, 'NOT_FOUND', 'Suggestion not found')
    if (!found.scope.access.permissions.canManage) return sendApiError(reply, 403,
      'CRM_SUGGESTION_NOT_AUTHORIZED', 'Manage access is required for this conversation')
    try {
      const row = await reconcileSuggestionRecord(deps.prisma, crm, actor, found.row, body.recordId)
      await publish(row)
      return createApiResponse(CommsCrmSuggestionDecisionResponseSchema.parse({
        state: 'done', suggestion: await responseFor(actor, row),
      }))
    } catch (error) { return handleError(reply, error) }
  })
}
