import type { Prisma, PrismaClient } from '@prisma/client'
import { requireAdmittedTeamScope, type NotificationIntentPreparation } from '@nessie/db'
import { createMentionUserAlerts, followReplyThread, listOpenChannelMentionCandidates,
  mergeMentionCandidates, resolveMessageMentions } from '@nessie/runtime'

import { readWorkerTeamDirectory } from '../authority/team-directory.js'

/** Network-backed identity resolution finishes before the owning message transaction. */
export const resolveMessageMentionRecipients = async (
  prisma: PrismaClient,
  input: { organizationId: string; channelId: string; content: string },
): Promise<string[]> => {
  if (!input.content.includes('@')) return []
  const scope = requireAdmittedTeamScope()
  const [members, channel, directory] = await Promise.all([
    prisma.channelMember.findMany({ where: { channelId: input.channelId }, select: { userId: true } }),
    prisma.channel.findUnique({ where: { id: input.channelId },
      select: { organizationId: true, teamId: true, systemChannelType: true, type: true, visibility: true } }),
    readWorkerTeamDirectory(),
  ])
  if (!channel || channel.organizationId !== input.organizationId || channel.teamId !== scope.teamId) return []
  const open = await listOpenChannelMentionCandidates(prisma, channel)
  return resolveMessageMentions(input.content, { members: mergeMentionCandidates(
    directory.filter(({ userId }) => members.some((member) => member.userId === userId)), open,
  ) }).userIds
}

/** Metadata and reply participation commit with the actual new message. No author alert fanout. */
export const prepareMessageMentionAlerts = async (
  tx: Pick<Prisma.TransactionClient, '$queryRaw' | 'messageThreadFollow'>,
  input: { organizationId: string; channelId: string; threadId: string; messageId: string;
    rootMessageId?: string | null; actorUserId?: string | null; actorAgentId?: string | null;
    recipientUserIds: readonly string[] },
): Promise<NotificationIntentPreparation> => {
  const result = await createMentionUserAlerts(tx, { ...input, mentionedUserIds: [...input.recipientUserIds] })
  await followReplyThread(tx, { rootMessageId: input.rootMessageId ?? input.messageId,
    userIds: [...result.preparedRecipientUserIds, ...result.unavailableRecipientUserIds],
  })
  return result
}
