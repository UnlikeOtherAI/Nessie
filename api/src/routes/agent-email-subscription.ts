import { routeParams } from '../lib/request-input.js'
import type { FastifyInstance, FastifyReply } from 'fastify'
import { resolveAgentMailReadiness } from '@nessie/agent-mail'
import { agentInTeamWhere, isSelectedTeam, selectedTeamIdOf } from '@nessie/db'
import { isAgentAccessibleToActor } from '@nessie/runtime'
import {
  AgentEmailSubscriptionStateSchema,
  UpdateAgentEmailSubscriptionBodySchema,
  type AuthorizedActionContext,
} from '@nessie/schemas'
import {
  agentEmailSubscriptionUnavailable,
  readAgentEmailSubscription,
  setAgentEmailSubscription,
} from '@nessie/team-admin'

import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { emitAuditEvent } from '../services/audit.js'
import type { RouteDeps } from './types.js'

/*
 * A person's own switch for an agent's emails
 * (docs/standards/agent-email-subscribers.md). Only the person reads and
 * presses it, for themselves, on an agent of the selected team they can open.
 * The agent mails them only while the switch is on; their address is read
 * from the team's directory at each send.
 */
export const registerAgentEmailSubscriptionRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  const { prisma, requireActorContext } = deps

  const agentFor = async (actor: AuthorizedActionContext, agentId: string) => {
    const teamId = selectedTeamIdOf(actor.tenant)
    if (actor.actor.actorType !== 'user' || !isSelectedTeam(teamId)) return null
    const agent = await prisma.agent.findFirst({
      select: { id: true, toolPolicy: true },
      where: { AND: [agentInTeamWhere(teamId, actor.actor.actorId), { deletedAt: null, id: agentId,
        organizationId: actor.tenant.organizationId, systemManaged: false }] },
    })
    if (!agent || !await isAgentAccessibleToActor(prisma, actor, agent.id)) return null
    return { ...agent, teamId }
  }
  const stateOf = (actor: AuthorizedActionContext, agent: NonNullable<Awaited<ReturnType<typeof agentFor>>>) =>
    readAgentEmailSubscription(prisma, {
      agentId: agent.id, teamId: agent.teamId, userId: actor.actor.actorId,
      unavailable: agentEmailSubscriptionUnavailable({
        emailConfigured: resolveAgentMailReadiness(deps.config.email).ready, toolPolicy: agent.toolPolicy,
      }),
    })
  const notFound = (reply: FastifyReply) => sendApiError(reply, 404, 'AGENT_NOT_FOUND', 'Agent not found')

  app.get('/api/v1/comms/agents/:agentId/email-subscription', async (request, reply) => {
    const actor = requireActorContext(request, reply)
    if (!actor) return reply
    const { agentId } = routeParams(request.params, 'agentId')
    const agent = await agentFor(actor, agentId)
    if (!agent) return notFound(reply)
    return createApiResponse(AgentEmailSubscriptionStateSchema.parse(await stateOf(actor, agent)))
  })

  app.put('/api/v1/comms/agents/:agentId/email-subscription', async (request, reply) => {
    const actor = requireActorContext(request, reply)
    if (!actor) return reply
    const body = parseInput(UpdateAgentEmailSubscriptionBodySchema, request.body, reply)
    if (!body) return reply
    const { agentId } = routeParams(request.params, 'agentId')
    const agent = await agentFor(actor, agentId)
    if (!agent) return notFound(reply)
    const current = await stateOf(actor, agent)
    // Turning it off is always the person's; turning it on needs an agent that may send.
    if (body.subscribed && current.unavailable) {
      return sendApiError(reply, 409, 'AGENT_EMAIL_UNAVAILABLE', 'This agent cannot send its emails yet.')
    }
    if (current.subscribed !== body.subscribed) {
      await setAgentEmailSubscription(prisma, { agentId: agent.id, organizationId: actor.tenant.organizationId,
        subscribed: body.subscribed, teamId: agent.teamId, userId: actor.actor.actorId })
      await emitAuditEvent(prisma, { action: 'agent.email_subscription.updated', actorContext: actor,
        metadata: { subscribed: body.subscribed }, outcome: 'success', resourceId: agent.id,
        resourceType: 'agent' })
    }
    return createApiResponse(AgentEmailSubscriptionStateSchema.parse(await stateOf(actor, agent)))
  })
}
