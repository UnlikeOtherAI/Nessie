import type { FastifyInstance, FastifyReply } from 'fastify'
import { AgentTriggerActivityRecordSchema, AgentTriggerRecordSchema, PaginationParamsSchema,
  type AuthorizedActionContext } from '@nessie/schemas'
import { z } from 'zod'
import { EmailTriggerSetupError, listAgentTriggers, readOwnPersonalAssistantTriggerHolder } from '@nessie/team-admin'
import { UoaEntitlementAuthorizationError } from '@nessie/runtime'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { listAgentTriggerActivity } from '../services/triggers.js'
import { listTriggerDeliveryHistory } from '../services/trigger-history.js'
import { createTriggerReader } from './trigger-readable.js'
import type { RouteDeps } from './types.js'

type TriggerReadDeps = Pick<RouteDeps,
  'isTriggerAccessibleToActor' | 'prisma' | 'requireActorContext' | 'requireOrgAdmin' | 'resolveAgentTriggerHolder'
>

/** The owning history and bounded activity previews share the trigger's reader gate. */
export const registerTriggerReadRoutes = (app: FastifyInstance, deps: TriggerReadDeps): void => {
  const reader = createTriggerReader(deps)
  const readableTrigger = async (actor: AuthorizedActionContext, id: string, reply: FastifyReply) => {
    try { return await reader(actor, id) }
    catch (error) {
      if (error instanceof UoaEntitlementAuthorizationError && error.kind === 'unavailable') {
        sendApiError(reply, 503, 'UOA_AUTHORIZATION_UNAVAILABLE', 'Your team access could not be confirmed. Try again.')
        return null
      }
      if (!(error instanceof EmailTriggerSetupError)) throw error
      sendApiError(reply, error.status, error.code, error.message)
      return null
    }
  }
  const holderForRead = async (actor: AuthorizedActionContext, agentId: string, reply: FastifyReply) => {
    const holder = await deps.resolveAgentTriggerHolder(actor, agentId)
    if (!holder) { sendApiError(reply, 404, 'AGENT_NOT_FOUND', 'Agent not found'); return null }
    if (holder.authorUserId === null) return deps.requireOrgAdmin(actor, reply) ? holder : null
    try {
      const own = await readOwnPersonalAssistantTriggerHolder(deps.prisma, actor, agentId)
      if (!own) sendApiError(reply, 404, 'AGENT_NOT_FOUND', 'Agent not found')
      return own
    } catch (error) {
      if (!(error instanceof EmailTriggerSetupError)) throw error
      sendApiError(reply, error.status, error.code, error.message)
      return null
    }
  }
  const AgentParams = z.object({ agentId: z.string().uuid() })
  app.get('/api/agents/:agentId/triggers', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor) return reply
    const params = parseInput(AgentParams, request.params, reply, 'params')
    if (!params) return reply
    const holder = await holderForRead(actor, params.agentId, reply)
    if (!holder) return reply
    return createApiResponse(AgentTriggerRecordSchema.array().parse(
      await listAgentTriggers(deps.prisma, params.agentId, holder)))
  })
  app.get('/api/agents/:agentId/triggers/activity', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor) return reply
    const params = parseInput(AgentParams, request.params, reply, 'params')
    if (!params) return reply
    const holder = await holderForRead(actor, params.agentId, reply)
    if (!holder) return reply
    return createApiResponse(AgentTriggerActivityRecordSchema.array().parse(
      await listAgentTriggerActivity(deps.prisma, params.agentId, holder)))
  })
  app.get('/api/triggers/:triggerId', async (request, reply) => {
    const actorContext = deps.requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }

    const { triggerId } = request.params as { triggerId: string }
    const readable = await readableTrigger(actorContext, triggerId, reply)
    if (reply.sent) return reply
    if (!readable) {
      sendApiError(reply, 404, 'TRIGGER_NOT_FOUND', 'Trigger not found')
      return reply
    }
    return createApiResponse(AgentTriggerRecordSchema.parse(readable.record))
  })

  app.get('/api/triggers/:triggerId/history', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor) return reply
    const { triggerId } = request.params as { triggerId: string }
    const readable = await readableTrigger(actor, triggerId, reply)
    if (reply.sent) return reply
    if (!readable) {
      sendApiError(reply, 404, 'TRIGGER_NOT_FOUND', 'Trigger not found')
      return reply
    }
    const query = parseInput(PaginationParamsSchema, request.query, reply, 'query')
    if (!query) return reply
    const page = await listTriggerDeliveryHistory(deps.prisma, readable.scope, query)
    return createApiResponse(page.data, page.meta)
  })
}
