import type { PrismaClient } from '@prisma/client'
import { canReadPrivateTicketWorkSource } from '@nessie/runtime'
import { parsePrivateAgentHomeKey, type UoaSessionIdentity } from '@nessie/schemas'

import type { TicketWorkThread } from './ticket-work-thread.js'

/** Historical private work keeps its source project basis after work ends or the ticket moves. */
export const canReadPrivateTicketWorkThread = async (
  prisma: PrismaClient,
  input: {
    threadId: string
    organizationId: string
    teamId: string
    userId: string
    uoaIdentity?: UoaSessionIdentity
    work: TicketWorkThread
    task: { organizationId: string; projectId: string | null } | null
  },
): Promise<boolean> => {
  const thread = await prisma.thread.findUnique({
    where: { id: input.threadId },
    select: { channel: { select: { dmKey: true } } },
  })
  const home = parsePrivateAgentHomeKey(thread?.channel.dmKey)
  if (!home) return true
  if (home.organizationId !== input.organizationId || home.ownerUserId !== input.userId) return false
  const task = input.task
  if (!task?.projectId || task.organizationId !== input.organizationId) return false
  return canReadPrivateTicketWorkSource(prisma, { ...input, ownerUserId: home.ownerUserId,
    agentId: home.agentId, projectIds: [input.work.projectId, task.projectId] })
}
