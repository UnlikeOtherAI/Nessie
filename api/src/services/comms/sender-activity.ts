import type { Prisma, PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { listChannelResponders } from '@nessie/team-admin'

/** Existing source threads and eligible mailbox responders, projected into the sender reader. */
export const readCommsSenderActivity = async (
  prisma: PrismaClient, actor: AuthorizedActionContext, where: Prisma.CommsConversationWhereInput,
) => {
  const [threads, endpoints] = await Promise.all([
    prisma.commsConversation.findMany({
      where: { AND: [where, { agentThreadId: { not: null } }] },
      select: { agentThread: { select: { id: true, channelId: true } } },
      orderBy: { agentThreadId: 'asc' },
    }),
    prisma.commsEndpoint.findMany({ where: { provider: 'email', status: 'active',
      streams: { some: { conversations: { some: { conversation: where } } } },
      grants: { some: { userId: actor.actor.actorId, role: { in: ['manager', 'responder'] } } },
    }, select: { id: true } }),
  ])
  const responders = await listChannelResponders(prisma, endpoints.map(endpoint => endpoint.id))
  const byEndpoint = new Map(responders.map(row => [row.endpointId, { id: row.agentId, name: row.agentName }]))
  // Keep the mailbox order. It determines which reply target the composer suggests.
  const replyTargets = endpoints.flatMap(({ id: endpointId }) => {
    const agent = byEndpoint.get(endpointId)
    return agent ? [{ endpointId, agent }] : []
  })
  return { replyTargets, activities: [...new Map(threads.flatMap(({ agentThread }) => agentThread
    ? [[agentThread.id, { threadId: agentThread.id, channelId: agentThread.channelId }] as const] : [])).values()] }
}
