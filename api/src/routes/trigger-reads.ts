import type { LiveEntitlements } from '@nessie/runtime'
import type { FastifyInstance, FastifyReply } from 'fastify'
import { AgentDoneTriggerListQuerySchema, AgentDoneTriggerRecordSchema, AgentTriggerActivityRecordSchema,
  AgentTriggerListQuerySchema, AgentTriggerRecordSchema, PaginationParamsSchema,
  isAdminActor, type AuthorizedActionContext } from '@nessie/schemas'
import { z } from 'zod'
import { EmailTriggerSetupError, listAgentTriggers, resolveAgentTriggerHolder,
  readOwnPersonalAssistantTriggerHolder } from '@nessie/team-admin'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { listAgentTriggerActivity, listDoneAgentTriggerRows } from '../services/triggers.js'
import { listTriggerDeliveryHistory } from '../services/trigger-history.js'
import { createTriggerReader } from './trigger-readable.js'
import type { RouteDeps } from './types.js'

type TriggerHolder = NonNullable<Awaited<ReturnType<RouteDeps['resolveAgentTriggerHolder']>>>

/**
 * Whose triggers on this agent the reader may list, or the refusal they get:
 * an organisation owner or admin for an agent's own triggers, the person
 * themselves for their Personal Assistant's. The agent's Triggers tab and the
 * About tab's attention read both ask this.
 */
export const readAgentTriggerHolder = async (
  deps: Pick<RouteDeps, 'prisma' | 'resolveAgentTriggerHolder'>, actor: AuthorizedActionContext, agentId: string,
  live?: LiveEntitlements,
  prepared?: Parameters<typeof resolveAgentTriggerHolder>[4] & {
    own?: Parameters<typeof readOwnPersonalAssistantTriggerHolder>[4] },
): Promise<{ holder: TriggerHolder } | { status: number; code: string; message: string }> => {
  const holder = live ? await resolveAgentTriggerHolder(deps.prisma, actor, agentId, live, prepared)
    : await deps.resolveAgentTriggerHolder(actor, agentId)
  if (!holder) return { status: 404, code: 'AGENT_NOT_FOUND', message: 'Agent not found' }
  if (holder.authorUserId === null) {
    return isAdminActor(actor) ? { holder }
      : { status: 403, code: 'FORBIDDEN', message: 'Owner or admin access required' }
  }
  try {
    const own = await readOwnPersonalAssistantTriggerHolder(deps.prisma, actor, agentId, live, prepared?.own)
    return own ? { holder: own } : { status: 404, code: 'AGENT_NOT_FOUND', message: 'Agent not found' }
  } catch (error) {
    if (!(error instanceof EmailTriggerSetupError)) throw error
    return { status: error.status, code: error.code, message: error.message }
  }
}

/**
 * The owning history and bounded activity previews share the trigger's reader gate.
 * An agent's list is read in two parts: everything live at once (`state=live`),
 * and its done one-off schedules a page at a time, behind the same holder.
 */
export const registerTriggerReadRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  const reader = createTriggerReader(deps)
  const readableTrigger = async (actor: AuthorizedActionContext, id: string, reply: FastifyReply) => {
    try { return await reader(actor, id) }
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
  const holderForRead = async (actor: AuthorizedActionContext, agentId: string, reply: FastifyReply) => {
    const read = await readAgentTriggerHolder(deps, actor, agentId)
    if ('holder' in read) return read.holder
    sendApiError(reply, read.status, read.code, read.message)
    return null
  }
  const AgentParams = z.object({ agentId: z.string().uuid() })
  app.get('/api/agents/:agentId/triggers', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor) return reply
    const params = parseInput(AgentParams, request.params, reply, 'params')
    if (!params) return reply
    const query = parseInput(AgentTriggerListQuerySchema, request.query, reply, 'query')
    if (!query) return reply
    const holder = await holderForRead(actor, params.agentId, reply)
    if (!holder) return reply
    return createApiResponse(AgentTriggerRecordSchema.array().parse(
      await listAgentTriggers(deps.prisma, params.agentId, holder, query)))
  })
  app.get('/api/agents/:agentId/triggers/done', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor) return reply
    const params = parseInput(AgentParams, request.params, reply, 'params')
    if (!params) return reply
    const query = parseInput(AgentDoneTriggerListQuerySchema, request.query, reply, 'query')
    if (!query) return reply
    const holder = await holderForRead(actor, params.agentId, reply)
    if (!holder) return reply
    const page = await listDoneAgentTriggerRows(deps.prisma, params.agentId, holder, query)
    return createApiResponse(AgentDoneTriggerRecordSchema.array().parse(page.data), page.meta)
  })
  app.get('/api/agents/:agentId/triggers/activity', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    if (!actor) return reply
    const params = parseInput(AgentParams, request.params, reply, 'params')
    if (!params) return reply
    const query = parseInput(AgentTriggerListQuerySchema, request.query, reply, 'query')
    if (!query) return reply
    const holder = await holderForRead(actor, params.agentId, reply)
    if (!holder) return reply
    return createApiResponse(AgentTriggerActivityRecordSchema.array().parse(
      await listAgentTriggerActivity(deps.prisma, params.agentId, holder, query)))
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
