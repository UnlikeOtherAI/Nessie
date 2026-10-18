import type { PrismaClient } from '@prisma/client'
import { createUoaHumanAdmission, prepareActorHumanAuthority, type HumanAuthorityAdmission } from '@nessie/runtime'
import type { AuthorizedActionContext } from '@nessie/schemas'

// eslint-disable-next-line no-restricted-syntax -- Test-only application ownership, keyed by isolated fixture client.
const admissions = new WeakMap<PrismaClient, HumanAuthorityAdmission>()
/** One actual admission factory per local fixture application; no fabricated receipt or UOA proof. */
export const localFixtureAdmission = (prisma: PrismaClient): HumanAuthorityAdmission => {
  let admission = admissions.get(prisma)
  if (!admission) {
    admission = createUoaHumanAdmission(prisma, { uoaConfigured: false })
    admissions.set(prisma, admission)
  }
  return admission
}

export const prepareLocalFixtureActor = async (
  prisma: PrismaClient, actor: AuthorizedActionContext,
): Promise<AuthorizedActionContext> => {
  if (actor.actionContext.uoaIdentity) throw new Error('A local fixture cannot invent a UOA source')
  const prepared = await prepareActorHumanAuthority(localFixtureAdmission(prisma), actor)
  if (prepared.decision.status !== 'allowed' || !prepared.actorContext) {
    throw new Error('The local fixture authorizer is not an active selected-team member')
  }
  return prepared.actorContext
}
