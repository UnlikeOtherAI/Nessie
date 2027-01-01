import { routeParams } from '../lib/request-input.js'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { AgentDoneTriggerListQuerySchema, AgentDoneTriggerRecordSchema, AgentTriggerActivityRecordSchema,
  AgentTriggerListQuerySchema, AgentTriggerRecordSchema, PaginationParamsSchema,
  type AuthorizedActionContext } from '@nessie/schemas'
import { z } from 'zod'
import { EmailTriggerSetupError, listAgentTriggers } from '@nessie/team-admin'
import { admitAgentTriggerRead, AgentTriggerWriteError } from '../services/agent-trigger-writes.js'
import { createApiResponse, isReplyAnswered, parseInput, sendApiError } from '../lib/api.js'
import { listAgentTriggerActivity, listDoneAgentTriggerRows } from '../services/triggers.js'
import { listTriggerDeliveryHistory, triggerDeliveryHistoryWhere } from '../services/trigger-history.js'
import { createManagedRunSourceReader } from '../services/managed-run-source.js'
import { createTriggerReader } from './trigger-readable.js'
import { isPersonsOwnSession } from '../lib/person-session.js'
import { readRepositoryFeedbackTrigger } from '../services/repository-feedback-history.js'
import { triggerOperationScope } from '../services/trigger-operation-scope.js'
import type { RouteDeps } from './types.js'

/**
 * The owning history and bounded activity previews share the trigger's reader gate.
 * An agent's list is read in two parts: everything live at once (`state=live`),
 * and its done one-off schedules a page at a time, behind the same holder.
 * The DM person's own session reads its rows through the same function on
 * the list, the Done list, activity and each page (`ownDirectRoomTriggerHolder`).
 */
export const registerTriggerReadRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  const reader = createTriggerReader(deps)
  const personalRead = { config: { directRoomTriggerRead: true } }
  const readableTrigger = async (
    request: FastifyRequest, actor: AuthorizedActionContext, id: string, reply: FastifyReply,
  ) => {
    try {
      const ordinary = await reader(actor, id, { personSession: isPersonsOwnSession(request, actor),
        directRoomOnly: request.directRoomTriggersOnly === true })
      if (ordinary) return { ...ordinary, repository: undefined }
      if (request.directRoomTriggersOnly || !z.string().uuid().safeParse(id).success) return null
      const feedback = await readRepositoryFeedbackTrigger(deps.prisma, actor, id)
      if (!feedback) return null
      const { trigger, where } = feedback
      return { scope: triggerOperationScope(actor, id), repository: where, record: AgentTriggerRecordSchema.parse({
        id, type: 'webhook', status: trigger.status, enabled: trigger.enabled, visibility: 'team', config: {},
        repositoryFeedbackOnly: true,
        createdAt: trigger.createdAt.toISOString(), updatedAt: trigger.updatedAt.toISOString(),
      }) }
    }
    catch (error) {
      if (error instanceof Error && error.message === 'UOA_AUTHORIZATION_UNAVAILABLE') {
        sendApiError(reply, 503, 'UOA_AUTHORIZATION_UNAVAILABLE', 'Your team access could not be confirmed. Try again.')
        return null
      }
      if (!(error instanceof EmailTriggerSetupError)) throw error
      sendApiError(reply, error.status, error.code, error.message)
      return null
    }
  }
  // The same admission the MCP `nessie_agent_triggers_list` tool reads through, plus the DM person's own session.
  const holderForRead = async (
    request: FastifyRequest, actor: AuthorizedActionContext, agentId: string, reply: FastifyReply,
  ) => {
    try {
      return await admitAgentTriggerRead(deps, actor, agentId,
        { personSession: isPersonsOwnSession(request, actor) })
    } catch (error) {
      if (!(error instanceof AgentTriggerWriteError)) throw error
      sendApiError(reply, error.status, error.code, error.message)
      return null
    }
  }
  const AgentParams = z.object({ agentId: z.string().uuid() })
  app.get('/api/v1/workflows/agents/:agentId/managed-run-sources', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return reply
    const params = parseInput(AgentParams, request.params, reply, 'params')
    if (!params) return reply
    reply.header('Cache-Control', 'private, no-store')
    return createApiResponse(await createManagedRunSourceReader(deps, actor).forAgent(params.agentId))
  })
  app.get('/api/v1/workflows/agents/:agentId/triggers', personalRead, async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor) return reply
    const params = parseInput(AgentParams, request.params, reply, 'params')
    if (!params) return reply
    const query = parseInput(AgentTriggerListQuerySchema, request.query, reply, 'query')
    if (!query) return reply
    const holder = await holderForRead(request, actor, params.agentId, reply)
    if (!holder) return reply
    return createApiResponse(AgentTriggerRecordSchema.array().parse(
      await listAgentTriggers(deps.prisma, params.agentId, holder, query)))
  })
  app.get('/api/v1/workflows/agents/:agentId/triggers/done', personalRead, async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor) return reply
    const params = parseInput(AgentParams, request.params, reply, 'params')
    if (!params) return reply
    const query = parseInput(AgentDoneTriggerListQuerySchema, request.query, reply, 'query')
    if (!query) return reply
    const holder = await holderForRead(request, actor, params.agentId, reply)
    if (!holder) return reply
    const page = await listDoneAgentTriggerRows(deps.prisma, params.agentId, holder, query)
    return createApiResponse(AgentDoneTriggerRecordSchema.array().parse(page.data), page.meta)
  })
  app.get('/api/v1/workflows/agents/:agentId/triggers/activity', personalRead, async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor) return reply
    const params = parseInput(AgentParams, request.params, reply, 'params')
    if (!params) return reply
    const query = parseInput(AgentTriggerListQuerySchema, request.query, reply, 'query')
    if (!query) return reply
    const holder = await holderForRead(request, actor, params.agentId, reply)
    if (!holder) return reply
    return createApiResponse(AgentTriggerActivityRecordSchema.array().parse(
      await listAgentTriggerActivity(deps.prisma, params.agentId, holder, query)))
  })
  app.get('/api/v1/workflows/triggers/:triggerId', personalRead, async (request, reply) => {
    const actorContext = deps.requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }

    const { triggerId } = routeParams(request.params, 'triggerId')
    const readable = await readableTrigger(request, actorContext, triggerId, reply)
    if (isReplyAnswered(reply)) return reply
    if (!readable) {
      sendApiError(reply, 404, 'TRIGGER_NOT_FOUND', 'Trigger not found')
      return reply
    }
    if (readable.record.privateManualStart || readable.repository) reply.header('Cache-Control', 'private, no-store')
    return createApiResponse(AgentTriggerRecordSchema.parse(readable.record))
  })

  app.get('/api/v1/workflows/triggers/:triggerId/history/:deliveryId/evidence', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor || !deps.requireUserActor(actor, reply)) return reply
    reply.header('Cache-Control', 'private, no-store')
    const params = parseInput(z.object({ triggerId: z.string().uuid(), deliveryId: z.string().uuid() }), request.params, reply, 'params')
    if (!params) return reply
    const readable = await readableTrigger(request, actor, params.triggerId, reply)
    if (isReplyAnswered(reply)) return reply
    const evidence = readable && !actor.actionContext.agentCredentialId && !actor.actionContext.agentId
      && readable.record.visibility === 'private'
      ? await deps.prisma.untrustedInputEvidence.findFirst({
        where: { deliveryId: params.deliveryId, expiresAt: { gt: new Date() }, delivery: {
          ...triggerDeliveryHistoryWhere(readable.scope), triggerId: params.triggerId,
          historyAudience: actor.actor.actorId, source: 'untrusted',
        } }, select: { body: true },
      }) : null
    if (!evidence) {
      sendApiError(reply, 404, 'EVIDENCE_NOT_FOUND', 'The original input is unavailable.')
      return reply
    }
    return createApiResponse(evidence)
  })

  app.get('/api/v1/workflows/triggers/:triggerId/history', personalRead, async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor) return reply
    const { triggerId } = routeParams(request.params, 'triggerId')
    const readable = await readableTrigger(request, actor, triggerId, reply)
    if (isReplyAnswered(reply)) return reply
    if (!readable) {
      sendApiError(reply, 404, 'TRIGGER_NOT_FOUND', 'Trigger not found')
      return reply
    }
    const query = parseInput(PaginationParamsSchema, request.query, reply, 'query')
    if (!query) return reply
    if (readable.record.privateManualStart || readable.repository) reply.header('Cache-Control', 'private, no-store')
    const page = await listTriggerDeliveryHistory(deps.prisma, readable.scope, query, readable.repository)
    if (!page) {
      sendApiError(reply, 404, 'TRIGGER_NOT_FOUND', 'Trigger not found')
      return reply
    }
    return createApiResponse(page.data, page.meta)
  })
}
