import type { Prisma } from '@prisma/client'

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
  endpoint.ownerUserId === null || endpoint.ownerUserId === userId
