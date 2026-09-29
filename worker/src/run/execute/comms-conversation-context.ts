import type { PrismaClient } from '@prisma/client'

/**
 * The Clients conversation a run's thread belongs to, when the thread is one
 * a channel's agent works a customer's conversation in
 * (docs/plans/2026-09-28-comms/meta-channel-agents.md §3, §6). Resolved from
 * the thread, never from anything the run was told: it is what the send gate
 * compares a reply token with, and what the Clients tools default to.
 */
export const loadCommsConversationIdForThread = async (
  prisma: Pick<PrismaClient, 'commsConversation'>,
  threadId: string,
): Promise<string | null> => {
  const conversation = await prisma.commsConversation.findUnique({
    where: { agentThreadId: threadId },
    select: { id: true },
  })
  return conversation?.id ?? null
}
