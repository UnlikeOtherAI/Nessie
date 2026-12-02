import type { PrismaClient } from '@prisma/client'
import { resolveOriginalActorEntitlements, type LiveEntitlements } from '@nessie/runtime'
import type { AuthorizedActionContext } from '@nessie/schemas'

/**
 * The live entitlements a work thread's write check needs in an organisation
 * bound to UnlikeOtherAI (`canPostInTicketWorkThread`): without them that
 * check refuses everyone there, the team's owner included. When UnlikeOtherAI
 * cannot answer now, the thread reads as read-only rather than failing the
 * request.
 */
export const ticketWorkViewerEntitlements = (
  prisma: PrismaClient,
  actorContext: AuthorizedActionContext,
): Promise<LiveEntitlements | undefined> =>
  resolveOriginalActorEntitlements(prisma, actorContext).catch(() => undefined)
