import type { PrismaClient } from '@prisma/client'
import type {
  WebsiteChatAvailability,
  WebsiteChatConversationState,
  WebsiteChatHandling,
  WebsiteChatLimits,
} from '@nessie/schemas'
import { prepareCommsAgentEndpointAuthority, CommsSourceAuthorityError, type CommsSourceAuthorityDeps, COMMS_WEB_CLOSED_STATES } from '@nessie/team-admin'

/*
 * Who answers a website chat, as the visitor's panel says it: the channel's
 * agent in `auto` while its automatic replies run, a person who holds the
 * conversation, or nobody yet. Read from the channel's own records on every
 * call — never kept between calls, since another replica may have changed them.
 */

/** A person who held a grant on the channel and was seen this recently makes the chat `live`. */
const PRESENCE_WINDOW_MS = 10 * 60_000

export type AutoAgent = { agentId: string; name: string }

/**
 * The channel's agent that replies automatically, when one does: the one
 * access row in `auto`, its agent not deleted, the manager who gave it the
 * role still managing the channel, and the widget's automatic replies not
 * paused. Null otherwise.
 */
export const findAutoAgent = async (
  prisma: PrismaClient,
  widget: { endpointId: string; organizationId: string; limits: WebsiteChatLimits },
  deps: CommsSourceAuthorityDeps = {},
): Promise<AutoAgent | null> => {
  if (widget.limits.autoRepliesPaused) return null
  const row = await prisma.commsEndpointAgentAccess.findFirst({
    where: { endpointId: widget.endpointId, mode: 'auto', agent: { deletedAt: null } },
    select: { agentId: true, grantedByUserId: true, agent: { select: { name: true } } },
  })
  if (!row) return null
  const endpoint = await prisma.commsEndpoint.findUnique({ where: { id: widget.endpointId }, select: { teamId: true } })
  if (!endpoint) return null
  try {
    const authority = await prepareCommsAgentEndpointAuthority(prisma, { endpointId: widget.endpointId,
      organizationId: widget.organizationId, teamId: endpoint.teamId, agentId: row.agentId }, deps)
    return await authority(prisma) ? { agentId: row.agentId, name: row.agent.name } : null
  } catch (error) {
    if (error instanceof CommsSourceAuthorityError && error.status === 'denied') return null
    throw error
  }
}

/**
 * `live` when an agent replies automatically, or when somebody with a grant
 * on the channel — a responder or a manager — was seen in this organisation
 * in the last ten minutes (their presence heartbeat, `UserPresence.lastSeenAt`;
 * only a signed-in member writes one). Otherwise the panel says nobody is here
 * now and still takes the message.
 */
export const readAvailability = async (
  prisma: PrismaClient,
  input: { endpointId: string; organizationId: string; agent: AutoAgent | null; now: Date },
): Promise<WebsiteChatAvailability> => {
  if (input.agent) return 'live'
  const grants = await prisma.commsEndpointGrant.findMany({
    where: { endpointId: input.endpointId }, select: { userId: true },
  })
  if (grants.length === 0) return 'leave_message'
  const present = await prisma.userPresence.count({
    where: {
      organizationId: input.organizationId,
      userId: { in: grants.map((grant) => grant.userId) },
      lastSeenAt: { gte: new Date(input.now.getTime() - PRESENCE_WINDOW_MS) },
    },
  })
  return present > 0 ? 'live' : 'leave_message'
}

export type ConversationSnapshot = { handling: WebsiteChatHandling; state: WebsiteChatConversationState }

/** The panel's status line from the conversation's own row: assigned, automated, or waiting; open or resolved. */
export const snapshotOf = (
  conversation: { state: string; assignedUserId: string | null; automationPausedAt: Date | null },
  agent: AutoAgent | null,
): ConversationSnapshot => ({
  handling: conversation.assignedUserId
    ? 'person'
    : agent && !conversation.automationPausedAt ? 'agent' : 'waiting',
  state: (COMMS_WEB_CLOSED_STATES as readonly string[]).includes(conversation.state) ? 'resolved' : 'open',
})
