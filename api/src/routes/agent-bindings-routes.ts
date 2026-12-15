import { routeParams } from '../lib/request-input.js'
import type { FastifyInstance, FastifyReply } from 'fastify'
import { AgentRecordSchema, CreateAgentBindingBodySchema } from '../contracts/agents.js'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import {
  AgentChannelBindingError,
  bindAgentToChannelAsPerson,
  unbindAgentFromChannelAsPerson,
} from '../services/agent-channel-bindings.js'
import { enqueueInvitedAgentMentionReplay } from '../services/agent-invite-reply.js'
import type { RouteDeps } from './types.js'

/*
 * An agent's conversations. Placing it in one and taking it out are the
 * person's own functions (`agent-channel-bindings.ts`), which the MCP channel
 * tools call too.
 */
export const registerAgentBindingsRoutes = (
  app: FastifyInstance, deps: RouteDeps,
): void => {
  const { prisma, requireActorContext } = deps

  const sendRefusal = (reply: FastifyReply, error: unknown): boolean => {
    if (!(error instanceof AgentChannelBindingError)) return false
    sendApiError(reply, error.status, error.code, error.message)
    return true
  }

  app.post('/api/v1/agents/:agentId/bindings', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }

    const body = parseInput(CreateAgentBindingBodySchema, request.body, reply)
    if (!body) {
      return reply
    }

    const { agentId } = routeParams(request.params, 'agentId')
    let agent
    try {
      agent = await bindAgentToChannelAsPerson(prisma, actorContext, agentId, body.channelId)
    } catch (error) {
      if (sendRefusal(reply, error)) return reply
      throw error
    }

    if (body.triggerMessageId) {
      await enqueueInvitedAgentMentionReplay(prisma, {
        actorContext,
        agent,
        channelId: body.channelId,
        messageId: body.triggerMessageId,
        organizationId: actorContext.tenant.organizationId,
      })
    }

    return createApiResponse(AgentRecordSchema.parse(agent))
  })

  app.delete('/api/v1/agents/:agentId/bindings/:channelId', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }

    const { agentId, channelId } = routeParams(request.params, 'agentId', 'channelId')
    try {
      await unbindAgentFromChannelAsPerson(prisma, actorContext, agentId, channelId)
    } catch (error) {
      if (sendRefusal(reply, error)) return reply
      throw error
    }
    return reply.code(204).send()
  })
}
