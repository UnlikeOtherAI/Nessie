import type { PrismaClient } from '@prisma/client'
import { privateAgentHomeKey, sharedAgentDmKey } from '@nessie/schemas'
import type { ConversationThreadRow } from './agent-conversation-projection.js'

type Viewer = { agentId: string; organizationId: string; teamId: string; userId: string }
export type ConversationHome = { channelId: string; agentId: string; label: string }

/**
 * A DM starts with the agent's name. A room rename writes a slug, so the
 * creation-time label is only replaceable in the viewer's own unrenamed
 * home. The caller must admit the agent and thread before using the label.
 */
export const findConversationAgent = async (prisma: PrismaClient, viewer: Viewer) => {
  const { organizationId, teamId, userId } = viewer
  const agentId = viewer.agentId.toLowerCase()
  const agent = await prisma.agent.findFirst({
    where: { id: agentId, deletedAt: null, OR: [{ organizationId }, { organizationId: null }] },
    select: {
      id: true, name: true, systemManaged: true,
      bindings: {
        where: {
          principalUserId: null,
          channel: {
            organizationId, teamId, type: 'dm', visibility: 'private', slug: null,
            dashboardId: null, systemChannelType: null, deletedAt: null,
            dmKey: { in: [
              privateAgentHomeKey({ agentId, organizationId, ownerUserId: userId }),
              sharedAgentDmKey({ agentId, organizationId, teamId, userId }),
            ] },
            members: { some: { userId }, every: { userId } },
            agentBindings: { every: { agentId } },
          },
        },
        select: { channelId: true },
      },
    },
  })
  if (!agent) return null
  const homes: ConversationHome[] = agent.systemManaged ? [] : agent.bindings.map(({ channelId }) =>
    ({ agentId: agent.id, channelId, label: agent.name }))
  return { homes }
}

/** The General thread takes the room name. Named conversations keep their own titles. */
export const withConversationHomeLabel = (row: ConversationThreadRow, homes: readonly ConversationHome[]) => {
  const home = homes.find(({ channelId }) => channelId === row.channel.id)
  return home && !row.channel.slug ? { ...row, channel: { ...row.channel, label: home.label } } : row
}
