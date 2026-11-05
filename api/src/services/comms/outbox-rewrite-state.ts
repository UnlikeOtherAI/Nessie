import type { PrismaClient } from '@prisma/client'

/** A completed or failed turn can leave some items unchanged. Retrying preserves that turn and its evidence. */
export const outboxRewriteCanRetry = async (prisma: Pick<PrismaClient, 'run' | 'runThreadPendingMessage'>,
  input: { agentId: string; threadId: string }) => {
  const where = { agentId: input.agentId, threadId: input.threadId }
  const [active, pending] = await Promise.all([
    prisma.run.count({ where: { ...where, status: { in: ['pending', 'running', 'waiting_approval',
      'waiting_input'] } } }),
    prisma.runThreadPendingMessage.count({ where }),
  ])
  return active === 0 && pending === 0
}
