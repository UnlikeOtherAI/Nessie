import type { PrismaClient } from '@prisma/client'
import { prepareActorHumanAuthority, resolveOriginalActorEntitlements,
  type HumanAuthorityAdmission, type LiveEntitlements } from '@nessie/runtime'
import type { AuthorizedActionContext } from '@nessie/schemas'

/**
 * A board or work-thread reader can see edit actions only with the original
 * selected-team authority. REST admission already prepared it. The MCP team
 * endpoint reconstructs its actor and supplies the admission that can prepare it.
 */
export const ticketWorkViewerEntitlements = async (
  prisma: PrismaClient,
  actorContext: AuthorizedActionContext,
  admission?: HumanAuthorityAdmission,
): Promise<LiveEntitlements | undefined> => {
  try {
    const actor = admission && actorContext.actionContext.uoaIdentity
      ? (await prepareActorHumanAuthority(admission, actorContext)).actorContext
      : actorContext
    return actor && await resolveOriginalActorEntitlements(prisma, actor)
  } catch {
    return undefined
  }
}
