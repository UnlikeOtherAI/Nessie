import type { PrismaClient } from '@prisma/client'
import { CLIENTS_REPLY_PURPOSE, type AuthorizedActionContext } from '@nessie/schemas'
import { hasClientsReach, type ClientsReach } from '@nessie/team-admin'

import { effectiveUserIdOfActor } from './pa-tools/access.js'

/*
 * Whose reach a run's Clients tools use (docs/plans/2026-09-28-comms/event-triggers.md
 * §7, "Helps when asked" is not a record). Resolved from the run itself, never
 * from anything it was told:
 *
 * - a customer's wake (`clients.reply`) reaches the channel of the
 *   conversation its thread belongs to, while the agent still answers it;
 * - any other run reaches the channels its effective user — the person who
 *   asked — holds a `responder` or `manager` grant on;
 * - a run with neither reaches nothing, and is never offered the tools.
 */

type Actor = Pick<AuthorizedActionContext, 'actionContext' | 'actor'>

/** The reach of a run with this purpose, person and thread conversation. */
export const clientsReach = async (
  prisma: Pick<PrismaClient, 'commsConversationStream'>,
  input: { purpose: string | null | undefined; effectiveUserId: string | null; commsConversationId: string | null },
): Promise<ClientsReach | null> => {
  if (input.purpose === CLIENTS_REPLY_PURPOSE) {
    if (!input.commsConversationId) return null
    const link = await prisma.commsConversationStream.findFirst({
      where: { conversationId: input.commsConversationId },
      orderBy: { streamId: 'asc' },
      select: { stream: { select: { endpointId: true } } },
    })
    return link ? { kind: 'wake', endpointId: link.stream.endpointId } : null
  }
  return input.effectiveUserId ? { kind: 'person', userId: input.effectiveUserId } : null
}

export const clientsReachOfRun = (
  prisma: Pick<PrismaClient, 'commsConversationStream'>,
  input: { actorContext: Actor; commsConversationId: string | null },
): Promise<ClientsReach | null> => clientsReach(prisma, {
  purpose: input.actorContext.actionContext.purpose,
  effectiveUserId: effectiveUserIdOfActor(input.actorContext),
  commsConversationId: input.commsConversationId,
})

/** Whether the run reaches any connected Clients channel; without one the Clients tools are withheld. */
export const runReachesClients = async (
  prisma: PrismaClient,
  input: { actorContext: Actor; agentId: string; commsConversationId: string | null; organizationId: string },
): Promise<boolean> => hasClientsReach(prisma, {
  organizationId: input.organizationId,
  agentId: input.agentId,
  reach: await clientsReachOfRun(prisma, input),
})
