import type { Prisma, PrismaClient } from '@prisma/client'
import { isGroupDmKey } from '@nessie/schemas'

import { browserTeamForChannel } from './session-team.js'

type SelfConversationDatabase =
  | Pick<PrismaClient, 'agentBinding' | 'channel' | 'thread'>
  | Prisma.TransactionClient

/**
 * A person's conversation with themselves — where they use the browser
 * directly — and the team their use there belongs to.
 *
 * The conversation is the direct message `findOrCreateDmChannel` makes with
 * the person at both ends. It is recognised here by what it is: a direct
 * message that is no system home, whose one member is this person, with no
 * agent bound — and no group that has shrunk to them, which only the channel
 * model's own group marker can tell (`isGroupDmKey`, the one shared reading of
 * a DM key; nothing else here reads the key). Its team is resolved the one way every
 * browser team is (`browserTeamForChannel`), with the caller's selected team
 * standing in while direct messages sit under the organisation's shared root.
 *
 * Null when the thread is not this person's conversation with themselves, or
 * no team can be named; callers answer that as a missing thread.
 */
export const selfConversationTeam = async (
  prisma: SelfConversationDatabase,
  input: { organizationId: string; selectedTeamId: string | null | undefined; threadId: string; userId: string },
): Promise<string | null> => {
  const thread = await prisma.thread.findFirst({
    where: { id: input.threadId, channel: { organizationId: input.organizationId, deletedAt: null } },
    select: {
      channel: {
        select: {
          dmKey: true,
          id: true,
          systemChannelType: true,
          type: true,
          members: { select: { userId: true }, take: 2 },
        },
      },
    },
  })
  const channel = thread?.channel
  if (!channel || channel.type !== 'dm' || channel.systemChannelType !== null) return null
  if (isGroupDmKey(channel.dmKey)) return null
  if (channel.members.length !== 1 || channel.members[0]?.userId !== input.userId) return null
  if (await prisma.agentBinding.count({ where: { channelId: channel.id } }) > 0) return null
  return browserTeamForChannel(prisma as Pick<PrismaClient, 'channel'>, {
    channelId: channel.id,
    organizationId: input.organizationId,
    selectedTeamId: input.selectedTeamId,
  })
}
