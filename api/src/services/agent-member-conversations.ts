import type { PrismaClient } from '@prisma/client'
import { agentInTeamWhere, agentRealtimeScopes, isSelectedTeam, selectedTeamIdOf } from '@nessie/db'
import { isAgentAccessibleToActor } from '@nessie/runtime'
import { isAdminActor, type AgentMemberConversations, type AuthorizedActionContext } from '@nessie/schemas'

import type { RouteDeps } from '../routes/types.js'
import { emitAuditEvent } from './audit.js'

/**
 * Opening a shared agent to the people of its team, or closing it again
 * (docs/standards/agent-member-conversations.md). With it open, each member
 * who can see the agent may start their own one-to-one chat with it
 * (`isMemberSharedAgentSingleDm`); placing it among several people stays an
 * admin's decision. The agent still runs with the asker's access.
 *
 * An admin's switch: a member's own agent is already theirs to chat with, and
 * opening the team's agent to everybody spends the team's allowance.
 */
export class AgentMemberConversationsError extends Error {
  constructor(
    readonly code: 'AGENT_NOT_FOUND' | 'AGENT_MEMBER_CONVERSATIONS_REFUSED' | 'AGENT_MEMBER_CONVERSATIONS_UNSUPPORTED',
    readonly statusCode: 403 | 404 | 409,
    message: string,
  ) {
    super(message)
  }
}

type Deps = { prisma: PrismaClient; realtimeHub?: Pick<RouteDeps['realtimeHub'], 'publishWs'> }

export const setAgentMemberConversations = async (
  deps: Deps,
  actor: AuthorizedActionContext,
  input: { agentId: string; allowed: boolean },
): Promise<AgentMemberConversations> => {
  const { prisma } = deps
  const teamId = selectedTeamIdOf(actor.tenant)
  const organizationId = actor.tenant.organizationId
  const notFound = () => new AgentMemberConversationsError('AGENT_NOT_FOUND', 404, 'Agent not found')
  if (actor.actor.actorType !== 'user' || !isSelectedTeam(teamId)) throw notFound()

  const agent = await prisma.agent.findFirst({
    select: { agentKind: true, id: true, memberConversations: true, parentAgentId: true, surfacePolicy: true,
      systemManaged: true, visibility: true },
    where: { AND: [agentInTeamWhere(teamId, actor.actor.actorId), { deletedAt: null, id: input.agentId,
      organizationId }] },
  })
  if (!agent || !(await isAgentAccessibleToActor(prisma, actor, agent.id))) throw notFound()
  if (!isAdminActor(actor)) {
    throw new AgentMemberConversationsError('AGENT_MEMBER_CONVERSATIONS_REFUSED', 403,
      'Only an organisation owner or admin can open an agent to the people of its team.')
  }
  // The kinds that already have a home with each person, or with one person, have nothing to open.
  if (agent.systemManaged || agent.agentKind !== 'shared' || agent.surfacePolicy !== 'shared'
    || agent.visibility !== 'team' || agent.parentAgentId !== null) {
    throw new AgentMemberConversationsError('AGENT_MEMBER_CONVERSATIONS_UNSUPPORTED', 409,
      'Only an agent shared with the team can be opened to its people.')
  }
  if (agent.memberConversations === input.allowed) return { agentId: agent.id, allowed: input.allowed }

  await prisma.agent.update({ data: { memberConversations: input.allowed }, where: { id: agent.id } })
  await emitAuditEvent(prisma, {
    actorContext: actor,
    action: 'agent.member_conversations.updated',
    metadata: { allowed: input.allowed },
    outcome: 'success',
    resourceId: agent.id,
    resourceType: 'agent',
  })
  await deps.realtimeHub?.publishWs(
    await agentRealtimeScopes(prisma, { agentId: agent.id, organizationId }),
    { data: { agentId: agent.id }, event: 'agent.updated' },
  )
  return { agentId: agent.id, allowed: input.allowed }
}
