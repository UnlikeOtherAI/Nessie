import type { Prisma } from '@prisma/client'
import { parseOrganizationId, parseUserId, type WsScope } from '@nessie/schemas'

import { teamScope } from './task-realtime.js'

/**
 * Owner-only Clients channels (docs/standards/imessage.md). A `CommsEndpoint`
 * with `ownerUserId` set — iMessage on its owner's Mac — is that person's
 * alone: nobody else in the team sees it, its conversations, counts, search
 * hits or anything derived from it, an organisation owner or admin included.
 * No team agent, automatic reply, outreach or CRM suggestion uses it.
 */

/** Person-facing reads: shared channels, and the reader's own owner-only ones. */
export const commsEndpointVisibleTo = (userId: string): Prisma.CommsEndpointWhereInput =>
  ({ OR: [{ ownerUserId: null }, { ownerUserId: userId }] })

/** System, agent and automation paths: shared channels only. */
export const COMMS_SHARED_ENDPOINT = { ownerUserId: null } as const satisfies Prisma.CommsEndpointWhereInput

/** Whether a reader may see one endpoint row they already hold. */
export const commsEndpointOwnerAllows = (endpoint: { ownerUserId: string | null }, userId: string | null): boolean =>
  !endpoint.ownerUserId || endpoint.ownerUserId === userId

/**
 * Where a change to one Clients conversation is announced (`comms.updated`):
 * its owner alone when it is on an owner-only channel, otherwise the team.
 */
export const commsConversationAudience = async (
  db: Pick<Prisma.TransactionClient, 'commsConversationStream'>,
  input: { organizationId: string; teamId: string; conversationId: string },
): Promise<WsScope> => {
  const owned = await db.commsConversationStream.findFirst({
    where: { conversationId: input.conversationId, stream: { endpoint: { ownerUserId: { not: null } } } },
    select: { stream: { select: { endpoint: { select: { ownerUserId: true } } } } },
  })
  const owner = owned?.stream.endpoint.ownerUserId
  return owner
    ? { kind: 'user', organizationId: parseOrganizationId(input.organizationId), userId: parseUserId(owner) }
    : teamScope(input.organizationId, input.teamId)
}
