import type { PrismaClient } from '@prisma/client'
import { canReadExecutorHostSession } from '@nessie/executor-manage'
import { prepareActorHumanAuthority, type HumanAuthorityAdmission } from '@nessie/runtime'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import type { DocumentDeliveryIdentity } from './delivery-entitlements.js'

/** Composition seam for live and replay dispatch; input is the connection's original identity. */
export const createCodingSessionEventEntitlement = (
  prisma: PrismaClient, humanAuthority?: HumanAuthorityAdmission,
) => async (input: DocumentDeliveryIdentity & { executorId: string; sessionId: string }): Promise<boolean> => {
  if (!input.teamId || !humanAuthority) return false
  try {
    const original = AuthorizedActionContextSchema.parse({ actor: { actorType: 'user', actorId: input.userId },
      tenant: { organizationId: input.organizationId, teamId: input.teamId },
      actionContext: { requestId: 'coding-session-realtime', uoaIdentity: input.uoaIdentity } })
    const { actorContext } = await prepareActorHumanAuthority(humanAuthority, original, { fresh: true })
    return !!actorContext && await canReadExecutorHostSession(prisma, { ...input, actorContext })
  } catch {
    return false
  }
}
