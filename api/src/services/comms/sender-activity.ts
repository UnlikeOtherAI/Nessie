import type { Prisma, PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { findChannelResponder } from '@nessie/team-admin'

/** Existing source threads and eligible mailbox responders, projected into the sender reader. */
export const readCommsSenderActivity = async (
  prisma: PrismaClient, actor: AuthorizedActionContext, where: Prisma.CommsConversationWhereInput,
) => {
  const [threads, endpoints] = await Promise.all([
    prisma.commsConversation.findMany({ where, select: { agentThread: { select: { id: true, channelId: true } } } }),
    prisma.commsEndpoint.findMany({ where: { provider: 'email', status: 'active',
      streams: { some: { conversations: { some: { conversation: where } } } },
      grants: { some: { userId: actor.actor.actorId, role: { in: ['manager', 'responder'] } } },
    }, select: { id: true } }),
  ])
  const replyTargets = []
  for (const endpoint of endpoints) {
    const responder = await findChannelResponder(prisma, endpoint.id)
    const agent = responder ? await prisma.agent.findUnique({ where: { id: responder.agentId },
      select: { id: true, name: true } }) : null
    if (agent) replyTargets.push({ endpointId: endpoint.id, agent })
  }
  return { replyTargets, activities: [...new Map(threads.flatMap(({ agentThread }) => agentThread
    ? [[agentThread.id, { threadId: agentThread.id, channelId: agentThread.channelId }] as const] : [])).values()] }
}
