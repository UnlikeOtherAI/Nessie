import type { PrismaClient } from '@prisma/client'
import { privateAgentHomeKey } from '@nessie/schemas'

/** Quoting a source into a new chat turn must not widen its audience. */
export const findInvestigationSource = (prisma: PrismaClient, input: {
  messageId: string; threadId: string; channelId: string; organizationId: string; teamId: string
  work?: { agentId: string; projectId: string; ownerUserId: string }
}) => {
  const roomScopes = [
    { scopeType: 'channel', scopeId: input.channelId },
    { scopeType: 'team', scopeId: input.teamId },
    { scopeType: 'organization', scopeId: input.organizationId },
  ]
  // Only the owner's private work home can carry its agent and work project
  // basis into a new reply. The send still checks the reader's live grants.
  const work = input.work
  const privateHome = work ? [{
    thread: { channel: { dmKey: privateAgentHomeKey({ ...work, organizationId: input.organizationId }),
      type: 'dm' as const, visibility: 'private' as const, systemChannelType: null,
      agentBindings: { some: { agentId: work.agentId } },
      members: { some: { userId: work.ownerUserId }, every: { userId: work.ownerUserId } } } },
    basisScopes: { every: { OR: [...roomScopes, { scopeType: 'agent', scopeId: work.agentId },
      { scopeType: 'project', scopeId: work.projectId }] } },
  }] : []
  return prisma.message.findFirst({
    where: {
      id: input.messageId, threadId: input.threadId, deletedAt: null, role: { in: ['assistant', 'user'] },
      thread: { channelId: input.channelId, channel: { organizationId: input.organizationId } },
      disclosureSources: { every: { sourceChannelId: input.channelId } },
      OR: [{ basisScopes: { every: { OR: roomScopes } } }, ...privateHome],
    },
    select: {
      id: true, content: true, metadata: true, role: true, agentId: true, userId: true,
      onBehalfOfUserId: true, rootMessageId: true,
      basisScopes: { select: { scopeType: true, scopeId: true } },
      disclosureSources: { select: { sourceChannelId: true, sourceAuthorUserId: true } },
      thread: { select: { channel: { select: { id: true, visibility: true } } } },
    },
  })
}
