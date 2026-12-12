import { selectedTeamIdOf } from '@nessie/db'
import { isAdminActor, type AuthorizedActionContext } from '@nessie/schemas'
import {
  AgentBindingError, bindAgentToChannel, loadChannelForAgentManagement, unbindAgentFromChannel,
} from '@nessie/team-admin'
import type { PrismaClient } from '@prisma/client'

import { checkPolicy } from './policy.js'

/*
 * Placing an agent in a conversation and taking it out, as the person asking:
 * the functions behind `POST /api/v1/agents/:agentId/bindings` and `DELETE
 * /api/v1/agents/:agentId/bindings/:channelId`, and the MCP channel tools
 * (docs/standards/paired-agents.md → "Agents"). A refusal is thrown as an
 * `AgentChannelBindingError` with the status, code and words both answer with.
 */

export class AgentChannelBindingError extends Error {
  override readonly name = 'AgentChannelBindingError'
  constructor(readonly status: number, readonly code: string, message: string) {
    super(message)
  }
}

/**
 * Owner or admin standing on a standard room, and NOT membership: an
 * organisation admin places an agent in a room they never joined, and doing so
 * must not quietly make them a member of it (decision 1 of the visibility
 * spec). `loadChannelForAgentManagement` is the one decision
 * `ChannelRecord.viewerCanManageAgents` also reports, so the control the client
 * draws and the answer this gives cannot drift apart.
 */
const admitChannel = async (
  prisma: PrismaClient, actor: AuthorizedActionContext, channelId: string, systemManagedMessage: string,
): Promise<void> => {
  if (!isAdminActor(actor)) throw new AgentChannelBindingError(403, 'FORBIDDEN', 'Owner or admin access required')
  const outcome = await loadChannelForAgentManagement(prisma, {
    channelId,
    isOrganizationAdmin: true,
    organizationId: actor.tenant.organizationId,
    teamId: selectedTeamIdOf(actor.tenant),
    userId: actor.actor.actorId,
  })
  if (outcome.kind === 'not_found') throw new AgentChannelBindingError(404, 'CHANNEL_NOT_FOUND', 'Channel not found')
  // Every system DM is a single-agent surface (see `bindAgentToChannel`), so
  // the refusal covers all of them, not only the Personal Assistant's.
  if (outcome.kind === 'system_managed') {
    throw new AgentChannelBindingError(403, 'CHANNEL_SYSTEM_MANAGED', systemManagedMessage)
  }
}

export const bindAgentToChannelAsPerson = async (
  prisma: PrismaClient, actor: AuthorizedActionContext, agentId: string, channelId: string,
) => {
  await admitChannel(prisma, actor, channelId, 'Agents cannot be bound to a system-managed conversation')
  const decision = await checkPolicy(prisma, actor, 'agent', 'bind', { agentId, channelId })
  if (!decision.allowed) {
    throw new AgentChannelBindingError(403, 'POLICY_DENIED', `Agent binding denied: ${decision.reasonCode}`)
  }
  try {
    const agent = await bindAgentToChannel(prisma, {
      agentId, channelId, organizationId: actor.tenant.organizationId, userId: actor.actor.actorId,
    })
    if (!agent) throw new AgentChannelBindingError(404, 'AGENT_NOT_FOUND', 'Agent not found')
    return agent
  } catch (error) {
    if (error instanceof AgentBindingError) throw new AgentChannelBindingError(403, error.code, error.message)
    throw error
  }
}

export const unbindAgentFromChannelAsPerson = async (
  prisma: PrismaClient, actor: AuthorizedActionContext, agentId: string, channelId: string,
): Promise<void> => {
  // Removing an agent takes the same standing as placing one, resolved
  // through the same loader: whoever the popup draws the Remove control for.
  await admitChannel(prisma, actor, channelId, 'System-managed conversation bindings are owned by their bootstrap')
  const decision = await checkPolicy(prisma, actor, 'agent', 'bind', { agentId, channelId })
  if (!decision.allowed) {
    throw new AgentChannelBindingError(403, 'POLICY_DENIED', `Agent unbinding denied: ${decision.reasonCode}`)
  }
  await unbindAgentFromChannel(prisma, { agentId, channelId, organizationId: actor.tenant.organizationId })
}
