import { canUseTeamSection } from '@nessie/db'
import type { Prisma, PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import {
  consumeActorHumanAuthority, prepareDerivedActorHumanAuthority, prepareSavedActorHumanAuthority,
} from '@nessie/runtime'
import { executorHumanOrganizationRole } from '../../executor-human-authority.js'
import { T3EnvironmentError, t3EnvironmentNotFound } from './errors.js'

export type T3EnvironmentDb = PrismaClient | Prisma.TransactionClient

/** Agent entrypoints must carry the canonical original human receipt, not just an effectiveUserId. */
export const requireT3EnvironmentHuman = async (
  prisma: T3EnvironmentDb, actor: AuthorizedActionContext, fresh = false,
): Promise<AuthorizedActionContext> => {
  if (!actor.tenant.teamId) return t3EnvironmentNotFound()
  let human = actor
  if (actor.actor.actorType !== 'user') {
    const userId = actor.actionContext.effectiveUserId
    if (!userId) return t3EnvironmentNotFound()
    const derived = await prepareDerivedActorHumanAuthority(actor, {
      ...actor, actor: { actorType: 'user', actorId: userId },
    })
    if (!derived.actorContext) {
      if (derived.decision.status === 'unavailable') {
        throw new T3EnvironmentError('T3_ENVIRONMENT_AUTHORITY_UNAVAILABLE')
      }
      return t3EnvironmentNotFound()
    }
    human = derived.actorContext
  }
  if (fresh && human.actionContext.uoaIdentity) {
    const prepared = await prepareSavedActorHumanAuthority(human, human, { fresh: true })
    if (!prepared.actorContext) {
      if (prepared.decision.status === 'unavailable') {
        throw new T3EnvironmentError('T3_ENVIRONMENT_AUTHORITY_UNAVAILABLE')
      }
      return t3EnvironmentNotFound()
    }
    human = prepared.actorContext
  }
  // Consume first so an upstream outage cannot masquerade as an empty directory.
  if (human.actionContext.uoaIdentity) {
    const decision = await consumeActorHumanAuthority(prisma, human)
    if (decision.status === 'unavailable' || decision.status === 'expired') {
      throw new T3EnvironmentError('T3_ENVIRONMENT_AUTHORITY_UNAVAILABLE')
    }
    if (decision.status !== 'allowed' || decision.entitlements.kind !== 'uoa'
      || !decision.entitlements.teamIds.includes(human.tenant.teamId!)) return t3EnvironmentNotFound()
  }
  if (!await executorHumanOrganizationRole(prisma, human.tenant.organizationId, human.actor.actorId, human)) {
    return t3EnvironmentNotFound()
  }
  if (!await canUseTeamSection(prisma, human, 'dev')) throw new T3EnvironmentError('T3_ENVIRONMENT_SCOPE_DENIED')
  return human
}
