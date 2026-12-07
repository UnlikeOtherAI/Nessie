import type { PrismaClient } from '@prisma/client'
import { globalAgentHomeKey } from '@nessie/schemas'
import { ensureGlobalAgentBootstrap } from './global-agent-bootstrap.js'
import { WIREFRAME_DESIGNER_BLUEPRINT, WIREFRAME_DESIGNER_SLUG } from './wireframe-designer.js'

export type WireframeConversationOwner = {
  organizationId: string
  teamId: string
  userId: string
  pageId: string
}

/**
 * One private thread per person and document the designer edits: a wireframe package or an HTML file.
 * `wireframePackageId` is that document's id; the stored name predates HTML files.
 * Called only after the document's current write entitlement has been admitted.
 */
export const ensureWireframeConversation = async (prisma: PrismaClient, input: WireframeConversationOwner) => {
  const home = await ensureGlobalAgentBootstrap(prisma, { ...input, blueprint: WIREFRAME_DESIGNER_BLUEPRINT })
  const threadId = await prisma.$transaction(async tx => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${home.channelId}), hashtext(${input.pageId}))`
    const existing = await tx.thread.findFirst({ where: {
      channelId: home.channelId, agentId: home.agentId, startedByUserId: input.userId,
      metadata: { path: ['wireframePackageId'], equals: input.pageId },
    }, select: { id: true } })
    if (existing) return existing.id
    const thread = await tx.thread.create({ data: {
      channelId: home.channelId, agentId: home.agentId, startedByUserId: input.userId,
      metadata: { wireframePackageId: input.pageId },
    }, select: { id: true } })
    return thread.id
  })
  return { ...home, threadId }
}

/** Server-created binding; neither tool arguments nor arbitrary message metadata establish it. */
export const isWireframeConversation = async (
  prisma: PrismaClient,
  input: WireframeConversationOwner & { threadId: string; agentId?: string; channelId?: string },
): Promise<boolean> => {
  const thread = await prisma.thread.findFirst({ where: {
    id: input.threadId, startedByUserId: input.userId,
    ...(input.channelId ? { channelId: input.channelId } : {}),
    ...(input.agentId ? { agentId: input.agentId } : {}),
    metadata: { path: ['wireframePackageId'], equals: input.pageId },
    agent: { systemManaged: true, systemSlug: WIREFRAME_DESIGNER_SLUG },
    channel: { organizationId: input.organizationId, deletedAt: null, archivedAt: null,
      systemChannelType: 'system_agent', type: 'dm', visibility: 'private',
      dmKey: globalAgentHomeKey({ ...input, slug: WIREFRAME_DESIGNER_SLUG }),
      members: { every: { userId: input.userId }, some: { userId: input.userId } },
    },
  }, select: { id: true } })
  return Boolean(thread)
}
