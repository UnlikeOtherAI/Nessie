import { channelInTeamWhere, isSelectedTeam } from '@nessie/db'
import type { PrismaClient } from '@prisma/client'

/**
 * Where pressing an agent DM's entry lands: its home, or the latest
 * conversation held in it (docs/standards/reply-threads.md → "Where the
 * agent's entry lands").
 *
 * The reader's own choice for one DM, stored on their membership beside
 * `muted` because it is the same kind of fact — how this person uses this
 * room. The home's switch writes it; the entry reads it from the channel
 * record (`startWithLatestConversation`).
 */
export type SetConversationStartOutcome =
  | { kind: 'updated'; startWithLatestConversation: boolean }
  /** Not a room this person is in — the same answer for one that does not exist. */
  | { kind: 'not_found' }
  /** A room with no agent in it has no home and no conversations to start with. */
  | { kind: 'not_agent_dm' }

export const setConversationStartForUser = async (
  prisma: PrismaClient,
  input: {
    channelId: string
    organizationId: string
    startWithLatestConversation: boolean
    teamId?: string
    userId: string
  },
): Promise<SetConversationStartOutcome> => {
  const membership = await prisma.channelMember.findFirst({
    where: {
      channelId: input.channelId,
      userId: input.userId,
      channel: {
        organizationId: input.organizationId,
        deletedAt: null,
        ...(isSelectedTeam(input.teamId) ? channelInTeamWhere(input.teamId, input.userId) : {}),
      },
    },
    select: {
      id: true,
      channel: { select: { type: true, agentBindings: { select: { id: true }, take: 1 } } },
    },
  })
  if (!membership) return { kind: 'not_found' }
  if (membership.channel.type !== 'dm' || membership.channel.agentBindings.length === 0) {
    return { kind: 'not_agent_dm' }
  }

  const updated = await prisma.channelMember.update({
    where: { id: membership.id },
    data: { startWithLatestConversation: input.startWithLatestConversation },
    select: { startWithLatestConversation: true },
  })
  return { kind: 'updated', startWithLatestConversation: updated.startWithLatestConversation }
}
