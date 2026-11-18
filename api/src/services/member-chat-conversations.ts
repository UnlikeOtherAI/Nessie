import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import {
  buildAgentEntitlementWhere,
  channelTeamInclude,
  ensureSharedAgentDm,
  loadTeamProjectScope,
  mapChannelRecord,
  memberChatAgentWhere,
  prepareAgentEntitlementScope,
} from '@nessie/team-admin'

import type { ChannelRecord } from '../contracts/team.js'

export type MemberChatConversationOutcome =
  /** No agent whose members may start a chat was named, or not alone by a member. */
  | { kind: 'none' }
  /** A member named such an agent with other people or agents: refused, in words. */
  | { kind: 'one_to_one_only'; agentName: string }
  | { kind: 'channel'; channel: ChannelRecord }

/**
 * Addressing a team agent whose members may start a chat
 * (docs/standards/agent-ownership.md → "Members may start a chat").
 *
 * The agent is looked up through the caller's own agent list
 * (`buildAgentEntitlementWhere`, which `GET /api/agents` answers), narrowed to
 * the agents carrying the fact (`memberChatAgentWhere`): so it is in the
 * selected team, and a supervised member reaches only one on their allowed
 * list. Whatever the list offers, this resolves, and nothing else.
 *
 * Named alone it opens the caller's own one-to-one conversation with it, the
 * same shared-agent DM (`ensureSharedAgentDm`, one per person and agent) that
 * an admin's start opens, found rather than duplicated. That is all a member
 * gains: named with anyone or anything else it is refused, because placing an
 * agent in a conversation with others stays an admin's act. For a caller who
 * may place agents (`mayPlaceAgents`) such a request is not this branch's, so
 * it answers `none` and the ordinary path decides.
 */
export const resolveMemberChatConversation = async (
  prisma: PrismaClient,
  input: {
    agentIds: string[]
    mayPlaceAgents: boolean
    organizationId: string
    /** The caller's session team: the conversation is that team's. */
    teamId: string
    userId: string
    userIds: string[]
    sourceActor?: AuthorizedActionContext
  },
): Promise<MemberChatConversationOutcome> => {
  const agentIds = Array.from(new Set(input.agentIds))
  if (agentIds.length === 0) return { kind: 'none' }
  const scope = await prepareAgentEntitlementScope(prisma, {
    includeUnbound: input.mayPlaceAgents, organizationId: input.organizationId,
    sourceActor: input.sourceActor, teamId: input.teamId, userId: input.userId,
  })
  if (!scope) return { kind: 'none' }
  const agent = await prisma.agent.findFirst({
    where: {
      AND: [buildAgentEntitlementWhere(scope), memberChatAgentWhere(input.teamId)],
      id: { in: agentIds },
      organizationId: input.organizationId,
    },
    // Oldest first, so naming two of them always refuses in the same name.
    orderBy: { createdAt: 'asc' },
    select: { id: true, name: true },
  })
  if (!agent) return { kind: 'none' }

  const otherUserIds = input.userIds.filter((userId) => userId !== input.userId)
  if (agentIds.length > 1 || otherUserIds.length > 0) {
    return input.mayPlaceAgents ? { kind: 'none' } : { agentName: agent.name, kind: 'one_to_one_only' }
  }

  const teamProject = await loadTeamProjectScope(prisma, {
    organizationId: input.organizationId, teamId: input.teamId,
  })
  if (!teamProject) return { kind: 'none' }
  const channelId = await ensureSharedAgentDm(prisma, {
    agentId: agent.id,
    agentName: agent.name,
    organizationId: input.organizationId,
    projectId: teamProject.projectId,
    teamId: input.teamId,
    userId: input.userId,
  })
  const channel = await prisma.channel.findUniqueOrThrow({ where: { id: channelId }, include: channelTeamInclude })
  return { channel: await mapChannelRecord(prisma, channel, input.userId), kind: 'channel' }
}
