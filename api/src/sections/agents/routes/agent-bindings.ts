import type { FastifyInstance } from 'fastify'
import {
  AGENT_BINDING_ERROR_CODES,
  AgentBindingError,
  bindAgentToChannel,
  loadChannelForAgentManagement,
  unbindAgentFromChannel,
} from '@nessie/team-admin'
import { z } from 'zod'

import {
  createApiResponse,
  parseRequest,
  sendApiError,
  sendNoContent,
} from '../../../platform/http.js'
import { checkPolicy } from '../../../services/policy.js'
import {
  AgentRecordSchema,
  CreateAgentBindingBodySchema,
} from '../contracts/agents.js'
import type { AgentsSectionDeps } from '../deps.js'
import { enqueueInvitedAgentMentionReplay } from '../services/agent-invite-reply.js'

const AgentParamsSchema = z.object({ agentId: z.string().min(1) })
const AgentBindingParamsSchema = z.object({
  agentId: z.string().min(1),
  channelId: z.string().min(1),
})

export const registerAgentBindingRoutes = (
  app: FastifyInstance,
  deps: Pick<
    AgentsSectionDeps,
    'prisma' | 'requireActorContext' | 'requireOrgAdmin'
  >,
): void => {
  const { prisma, requireActorContext, requireOrgAdmin } = deps

  app.post(
    '/:agentId/bindings',
    { config: { rateLimitBucket: 'agentWriteIp' } },
    async (request, reply) => {
      const actorContext = requireActorContext(request, reply)
      if (!actorContext) {
        return reply
      }

      const parsed = parseRequest(
        { body: CreateAgentBindingBodySchema, params: AgentParamsSchema },
        request,
        reply,
      )
      if (!parsed) {
        return reply
      }
      const { body, params: { agentId } } = parsed

      // Owner or admin standing on a standard room, and NOT membership: an
      // organisation admin places an agent in a room they never joined, and
      // doing so must not quietly make them a member of it (decision 1 of the
      // visibility spec). `loadChannelForAgentManagement` is the one decision
      // `ChannelRecord.viewerCanManageAgents` also reports, so the control the
      // client draws and the answer this route gives cannot drift apart.
      if (!requireOrgAdmin(actorContext, reply)) {
        return reply
      }
      const outcome = await loadChannelForAgentManagement(prisma, {
        channelId: body.channelId,
        isOrganizationAdmin: true,
        organizationId: actorContext.tenant.organizationId,
        userId: actorContext.actor.actorId,
      })
      if (outcome.kind === 'not_found') {
        sendApiError(reply, 404, 'CHANNEL_NOT_FOUND', 'Channel not found')
        return reply
      }
      // Every system DM is a single-agent surface (see `bindAgentToChannel`), so
      // the refusal covers all of them, not only the Personal Assistant's.
      if (outcome.kind === 'system_managed') {
        sendApiError(
          reply,
          403,
          'CHANNEL_SYSTEM_MANAGED',
          'Agents cannot be bound to a system-managed conversation',
        )
        return reply
      }

      // Policy check: user must be allowed to bind agents
      const bindDecision = await checkPolicy(prisma, actorContext, 'agent', 'bind', {
        agentId,
        channelId: body.channelId,
      })
      if (!bindDecision.allowed) {
        sendApiError(reply, 403, 'POLICY_DENIED', `Agent binding denied: ${bindDecision.reasonCode}`)
        return reply
      }

      let agent
      try {
        agent = await bindAgentToChannel(prisma, {
          agentId,
          channelId: body.channelId,
          organizationId: actorContext.tenant.organizationId,
          userId: actorContext.actor.actorId,
          ...(body.confirmBrowserSharing === undefined
            ? {}
            : { confirmBrowserSharing: body.confirmBrowserSharing }),
        })
      } catch (error) {
        if (
          error instanceof AgentBindingError
          && error.code === AGENT_BINDING_ERROR_CODES.PRIVATE_VISIBILITY
        ) {
          sendApiError(reply, 403, error.code, error.message)
          return reply
        }
        if (
          error instanceof AgentBindingError
          && error.code === AGENT_BINDING_ERROR_CODES.BROWSER_LOGINS_PRESENT
        ) {
          // 409, not 403: the caller may proceed, but only after being told
          // what the channel's members would inherit.
          sendApiError(reply, 409, error.code, error.message)
          return reply
        }
        throw error
      }
      if (!agent) {
        sendApiError(reply, 404, 'AGENT_NOT_FOUND', 'Agent not found')
        return reply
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
    },
  )

  app.delete(
    '/:agentId/bindings/:channelId',
    { config: { rateLimitBucket: 'agentWriteIp' } },
    async (request, reply) => {
      const actorContext = requireActorContext(request, reply)
      if (!actorContext) {
        return reply
      }

      const parsed = parseRequest({ params: AgentBindingParamsSchema }, request, reply)
      if (!parsed) return reply
      const { agentId, channelId } = parsed.params
      // Removing an agent takes the same standing as placing one, resolved
      // through the same loader: whoever the popup draws the Remove control for.
      if (!requireOrgAdmin(actorContext, reply)) {
        return reply
      }
      const outcome = await loadChannelForAgentManagement(prisma, {
        channelId,
        isOrganizationAdmin: true,
        organizationId: actorContext.tenant.organizationId,
        userId: actorContext.actor.actorId,
      })
      if (outcome.kind === 'not_found') {
        sendApiError(reply, 404, 'CHANNEL_NOT_FOUND', 'Channel not found')
        return reply
      }
      if (outcome.kind === 'system_managed') {
        sendApiError(
          reply,
          403,
          'CHANNEL_SYSTEM_MANAGED',
          'System-managed conversation bindings are owned by their bootstrap',
        )
        return reply
      }

      const unbindDecision = await checkPolicy(
        prisma,
        actorContext,
        'agent',
        'bind',
        { agentId, channelId },
      )
      if (!unbindDecision.allowed) {
        sendApiError(
          reply,
          403,
          'POLICY_DENIED',
          `Agent unbinding denied: ${unbindDecision.reasonCode}`,
        )
        return reply
      }

      await unbindAgentFromChannel(prisma, {
        agentId,
        channelId,
        organizationId: actorContext.tenant.organizationId,
      })
      return sendNoContent(reply)
    },
  )
}
