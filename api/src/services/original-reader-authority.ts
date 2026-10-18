import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext, UoaSessionIdentity } from '@nessie/schemas'
import { consumeActorHumanAuthority, matchesCapturedHumanAuthority, resolveLiveEntitlements,
  type LiveEntitlements } from '@nessie/runtime'

/** Request and delivery readers carry their own original proof; roster labels confer no access. */
export const resolveOriginalReaderEntitlements = async (
  prisma: PrismaClient,
  input: { organizationId: string; teamId: string; userId: string; uoaIdentity?: UoaSessionIdentity },
  actor?: AuthorizedActionContext,
): Promise<LiveEntitlements> => {
  if (!actor || !input.uoaIdentity) return resolveLiveEntitlements(prisma, input)
  const expected = { actor: { actorType: 'user', actorId: input.userId },
    tenant: { organizationId: input.organizationId, teamId: input.teamId },
    actionContext: { requestId: 'original-reader', uoaIdentity: input.uoaIdentity } } as AuthorizedActionContext
  if (!matchesCapturedHumanAuthority(expected, actor)) return { kind: 'denied' }
  const current = await consumeActorHumanAuthority(prisma, actor)
  return current.status === 'allowed' ? current.entitlements : { kind: 'denied' }
}
