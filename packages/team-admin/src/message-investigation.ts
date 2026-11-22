import type { PrismaClient } from '@prisma/client'

/** Quoting a source into a new chat turn must not widen its audience. */
export const findInvestigationSource = (prisma: PrismaClient, input: {
  messageId: string; threadId: string; channelId: string; organizationId: string; teamId: string
}) => prisma.message.findFirst({
  where: {
    id: input.messageId, threadId: input.threadId, deletedAt: null, role: { in: ['assistant', 'user'] },
    thread: { channelId: input.channelId, channel: { organizationId: input.organizationId } },
    disclosureSources: { every: { sourceChannelId: input.channelId } },
    basisScopes: { every: { OR: [
      { scopeType: 'channel', scopeId: input.channelId },
      { scopeType: 'team', scopeId: input.teamId },
      { scopeType: 'organization', scopeId: input.organizationId },
    ] } },
  },
  select: {
    id: true, content: true, metadata: true, role: true, agentId: true, userId: true,
    onBehalfOfUserId: true, rootMessageId: true,
    basisScopes: { select: { scopeType: true, scopeId: true } },
    disclosureSources: { select: { sourceChannelId: true, sourceAuthorUserId: true } },
    thread: { select: { channel: { select: { id: true, visibility: true } } } },
  },
})
