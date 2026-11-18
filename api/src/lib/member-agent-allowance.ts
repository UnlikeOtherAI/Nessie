import type { FastifyReply } from 'fastify'
import type { PrismaClient } from '@prisma/client'
import { isSelectedTeam, selectedTeamIdOf } from '@nessie/db'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { agentsRefusedToMember } from '@nessie/team-admin'

import { sendApiError } from './api.js'

/**
 * Refuses a supervised member who opens or starts a conversation with an
 * agent their team's admins did not choose for them
 * (docs/standards/member-agent-rules.md → "Agents a member may use"). Their
 * own Personal Assistant is always allowed. True when the refusal was sent.
 */
export const refuseAgentsNotAllowedForMember = async (
  prisma: PrismaClient,
  reply: FastifyReply,
  actorContext: AuthorizedActionContext,
  agentIds: readonly string[],
): Promise<boolean> => {
  const teamId = selectedTeamIdOf(actorContext.tenant)
  if (actorContext.actor.actorType !== 'user' || !isSelectedTeam(teamId) || agentIds.length === 0) return false
  const refused = await agentsRefusedToMember(prisma, {
    organizationId: actorContext.tenant.organizationId, teamId, userId: actorContext.actor.actorId,
  }, agentIds)
  if (refused.length === 0) return false
  sendApiError(reply, 403, 'AGENT_NOT_ALLOWED',
    "Your team's admins have not chosen this agent for you. Ask one of them if you need it.")
  return true
}
