import { createMcpSecretResolver } from '@nessie/mcp-manage'
import { teamScope } from '@nessie/team-admin'
import {
  CommsCrmSuggestionConfirmInputSchema,
  CommsCrmSuggestionDecisionInputSchema,
  CommsCrmSuggestionDecisionResponseSchema,
  CommsCrmSuggestionListResponseSchema,
  CommsCrmSuggestionReconcileInputSchema,
} from '@nessie/schemas'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { z } from 'zod'

import { createApiResponse, parseInput, sendApiError } from '../../lib/api.js'
import { createSuggestionRecord, confirmSuggestionRecord,
  preflightSuggestionRecord, reconcileSuggestionRecord } from '../../services/comms/crm-message-suggestion-actions.js'
import { enqueueConversationSuggestionReviews, listConversationSuggestions,
  suggestionActionReason, suggestionConversation, suggestionView } from '../../services/comms/crm-message-suggestions.js'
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
const definitiveRefusals = new Set([
  'CRM_FIELD_REQUIRED', 'CRM_FIELD_VALUE_INVALID', 'CRM_FIELD_NOT_WRITABLE',
  'CRM_SCHEMA_CHANGED', 'CRM_AUTHORITY_CHANGED', 'CRM_RECORD_CHANGED',
  'CRM_UNAUTHORIZED', 'CRM_SCOPE_NOT_FOUND', 'CRM_RECORD_NOT_FOUND',
  'CRM_REFERENCE_INVALID', 'CRM_REFERENCE_CHANGED', 'CRM_MODEL_INCOMPLETE',
  'CRM_AFFILIATION_MODEL_UNCONFIGURED', 'CRM_ADDRESS_LINK_UNAVAILABLE',
  'CRM_CONFIRMATION_INVALID', 'CRM_CONFIRMATION_CHANGED',
])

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
    if (error instanceof CrmRecordError) {
      return sendApiError(reply, error.status, error.code, error.code)
    }
    if (sendCustomerProviderError(reply, error)) return reply
    throw error
  }
  const restoreDefinitiveRefusal = async (id: string, error: unknown) => {
    if (!(error instanceof CrmRecordError) || !definitiveRefusals.has(error.code)) return
    await deps.prisma.commsCrmMessageSuggestion.updateMany({ where: { id, status: 'unknown' },
      data: { status: 'open', continuation: null, continuationStage: null,
        confirmationMessage: null, decidedByUserId: null } })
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
    const configured = await deps.prisma.commsCrmAuthority.findUnique({ where: {
      organizationId_teamId: { organizationId: row.organizationId, teamId: row.teamId },
    }, select: { provider: true } })
    const authority = await loadVisibleCustomerAuthority(deps.prisma, actor, row.teamId)
    const reason = suggestionActionReason(row, Boolean(configured), Boolean(authority))
    return suggestionView(row, Boolean(authority) && !['needs_target', 'unsupported'].includes(reason ?? ''),
      reason, actor.actor.actorId)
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
      suggestions: await listConversationSuggestions(deps.prisma, actor, params.id, scope.teamId),
      reviewStatus,
    }))
  })

  app.post('/api/comms/conversations/:id/crm-suggestions/retry', async (request, reply) => {
    const actor = actorFor(request, reply, true)
    const params = parseInput(ConversationParams, request.params, reply, 'params')
    if (!actor || !params) return reply
    const scope = await suggestionConversation(deps.prisma, actor, params.id)
    if (!scope) return sendApiError(reply, 404, 'NOT_FOUND', 'Conversation not found')
    const reviewStatus = await enqueueConversationSuggestionReviews(deps.prisma, actor, crm, profile,
      params.id, scope.teamId, true)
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
      if (found.row.providerRecordId || found.row.continuation) return sendApiError(reply, 409,
        'CRM_PARTIAL_CREATE', 'A CRM confirmation or record is pending; review it before cancelling')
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
    if (body.name && found.row.kind !== 'person') return sendApiError(reply, 400,
      'CRM_SUGGESTION_NAME_NOT_APPLICABLE', 'Only a person has an editable name')
    if (found.row.kind === 'person' && found.row.sourceKind === 'cc'
      && (!body.name || body.name.toLowerCase() === found.row.sourceText?.toLowerCase())) {
      return sendApiError(reply, 400, 'CRM_SUGGESTION_NAME_REQUIRED', 'Enter a name for this person')
    }
    if (!(await responseFor(actor, found.row)).canAct) return sendApiError(reply, 403,
      'CRM_SUGGESTION_NOT_ACTIONABLE', 'This suggestion cannot be created yet')
    const proposed = body.name ? { ...found.row, displayName: body.name } : found.row
    try { await preflightSuggestionRecord(deps.prisma, crm, actor, proposed) }
    catch (error) { return handleError(reply, error) }
    const claim = await deps.prisma.commsCrmMessageSuggestion.updateMany({ where: {
      id: found.row.id, status: 'open', continuation: null,
    }, data: { status: 'unknown', ...(body.name ? { displayName: body.name } : {}) } })
    if (claim.count !== 1) return sendApiError(reply, 409, 'CRM_SUGGESTION_CHANGED',
      'This suggestion changed; review the latest card')
    const current = await deps.prisma.commsCrmMessageSuggestion.findUniqueOrThrow({ where: { id: found.row.id } })
    try {
      const result = await createSuggestionRecord(deps.prisma, crm, actor, current)
      await publish(result.row)
      return createApiResponse(CommsCrmSuggestionDecisionResponseSchema.parse({
        state: result.state, suggestion: await responseFor(actor, result.row),
        ...(result.state === 'confirmation' ? { message: result.message,
          continuation: result.continuation } : {}),
      }))
    } catch (error) {
      await restoreDefinitiveRefusal(current.id, error)
      await publish(current)
      return handleError(reply, error)
    }
  })

  app.post('/api/comms/crm-suggestions/:id/confirm', async (request, reply) => {
    const actor = actorFor(request, reply, true)
    const params = parseInput(SuggestionParams, request.params, reply, 'params')
    const body = parseInput(CommsCrmSuggestionConfirmInputSchema, request.body, reply)
    if (!actor || !params || !body) return reply
    const found = await rowFor(actor, params.id)
    if (!found) return sendApiError(reply, 404, 'NOT_FOUND', 'Suggestion not found')
    if (found.row.status !== 'open' || found.row.continuation !== body.continuation
      || found.row.decidedByUserId !== actor.actor.actorId) {
      return sendApiError(reply, 409, 'CRM_CONFIRMATION_CHANGED', 'Confirmation changed')
    }
    const claim = await deps.prisma.commsCrmMessageSuggestion.updateMany({ where: {
      id: found.row.id, status: 'open', continuation: body.continuation,
    }, data: { status: 'unknown' } })
    if (claim.count !== 1) return sendApiError(reply, 409, 'CRM_SUGGESTION_CHANGED',
      'This suggestion changed; review the latest card')
    const current = await deps.prisma.commsCrmMessageSuggestion.findUniqueOrThrow({ where: { id: found.row.id } })
    try {
      const result = await confirmSuggestionRecord(deps.prisma, crm, actor, current, body.continuation)
      await publish(result.row)
      return createApiResponse(CommsCrmSuggestionDecisionResponseSchema.parse({
        state: result.state, suggestion: await responseFor(actor, result.row),
        ...(result.state === 'confirmation' ? { message: result.message,
          continuation: result.continuation } : {}),
      }))
    } catch (error) {
      await restoreDefinitiveRefusal(current.id, error)
      await publish(current)
      return handleError(reply, error)
    }
  })

  app.post('/api/comms/crm-suggestions/:id/reconcile', async (request, reply) => {
    const actor = actorFor(request, reply, true)
    const params = parseInput(SuggestionParams, request.params, reply, 'params')
    const body = parseInput(CommsCrmSuggestionReconcileInputSchema, request.body, reply)
    if (!actor || !params || !body) return reply
    const found = await rowFor(actor, params.id)
    if (!found) return sendApiError(reply, 404, 'NOT_FOUND', 'Suggestion not found')
    try {
      const row = await reconcileSuggestionRecord(deps.prisma, crm, actor, found.row, body.recordId)
      await publish(row)
      return createApiResponse(CommsCrmSuggestionDecisionResponseSchema.parse({
        state: 'done', suggestion: await responseFor(actor, row),
      }))
    } catch (error) { return handleError(reply, error) }
  })
}
