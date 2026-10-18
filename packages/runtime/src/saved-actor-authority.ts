import type { Prisma, PrismaClient } from '@prisma/client'
import { AuthorizedActionContextSchema, captureActorAuthorityReference, matchesActorAuthorityReference,
  type AuthorizedActionContext } from '@nessie/schemas'
import { consumeActorHumanAuthority, prepareActorHumanAuthority, prepareSavedActorHumanAuthority } from './actor-human-authority.js'
import { resolveLiveEntitlementDecision } from './uoa-live-entitlements.js'
import type { HumanAuthorityAdmission, HumanAuthorityDecision, HumanAuthorityPrepareOptions } from './uoa-human-admission.js'

export type SavedActorAuthorityScope = { organizationId: string; teamId: string; userId: string }
type Db = PrismaClient | Prisma.TransactionClient
type Decision = HumanAuthorityDecision | { status: 'expired' }
const denied = (): HumanAuthorityDecision => ({ status: 'denied', interactionRequired: true })

const matchesScope = (actor: AuthorizedActionContext, scope: SavedActorAuthorityScope): boolean =>
  actor.tenant.organizationId === scope.organizationId
  && (actor.tenant.teamId ?? actor.actionContext.teamId) === scope.teamId
  && (!actor.tenant.teamId || !actor.actionContext.teamId || actor.tenant.teamId === actor.actionContext.teamId)
  && (actor.actor.actorType === 'user' ? actor.actor.actorId : actor.actionContext.effectiveUserId) === scope.userId
  && (!actor.actionContext.effectiveUserId || actor.actionContext.effectiveUserId === scope.userId)

/** Legacy local sources retain local membership checks; bound sources never acquire a later login. */
const localStanding = async (db: Db, scope: SavedActorAuthorityScope): Promise<HumanAuthorityDecision> => {
  const [organization, user, team, member] = await Promise.all([
    db.organization.findUnique({ where: { id: scope.organizationId }, select: { externalOrgId: true } }),
    db.user.findUnique({ where: { id: scope.userId }, select: { uoaSub: true } }),
    db.team.findFirst({ where: { id: scope.teamId, project: { organizationId: scope.organizationId } },
      select: { externalOrgId: true, externalTeamId: true, systemManaged: true } }),
    db.teamMember.findUnique({ where: { teamId_userId: { teamId: scope.teamId, userId: scope.userId } },
      select: { id: true } }),
  ])
  if (!organization || organization.externalOrgId || !user || user.uoaSub || !team || team.systemManaged
    || team.externalOrgId || team.externalTeamId || !member) return denied()
  const decision = await resolveLiveEntitlementDecision(db, scope)
  return decision.status === 'allowed' ? { ...decision, recheckBy: null }
    : decision.status === 'unavailable' ? decision : denied()
}

export type PreparedSavedActorAuthority = {
  readonly decision: Decision
  readonly actorContext?: AuthorizedActionContext
  consume(tx: Db, currentOrigin: unknown): Promise<Decision>
}

/** Re-admit the exact persisted source before locks using this application's existing factory. */
export const prepareSavedActorAuthority = async (
  prisma: PrismaClient, input: SavedActorAuthorityScope & { origin: unknown },
  admission?: HumanAuthorityAdmission,
  reader?: AuthorizedActionContext,
  options?: HumanAuthorityPrepareOptions,
): Promise<PreparedSavedActorAuthority> => {
  const scope = { organizationId: input.organizationId, teamId: input.teamId, userId: input.userId }
  const parsed = AuthorizedActionContextSchema.safeParse(input.origin)
  const original = parsed.success ? captureActorAuthorityReference(parsed.data) : undefined
  const organization = await prisma.organization.findUnique({ where: { id: scope.organizationId },
    select: { externalOrgId: true } })
  let actorContext: AuthorizedActionContext | undefined
  let decision: Decision = denied()
  const localLegacy = input.origin == null && organization?.externalOrgId === null
  if (localLegacy) decision = await localStanding(prisma, scope)
  else if (original && matchesScope(original, scope)) {
    if (organization?.externalOrgId && (admission || reader)) {
      const prepared = admission ? await prepareActorHumanAuthority(admission, original, options)
        : await prepareSavedActorHumanAuthority(reader!, original, options)
      decision = prepared.decision
      actorContext = prepared.actorContext
    } else if (organization?.externalOrgId === null && !original.actionContext.uoaIdentity) {
      decision = await localStanding(prisma, scope)
      if (decision.status === 'allowed') actorContext = original
    }
  }
  return Object.freeze({ decision, ...(actorContext ? { actorContext } : {}),
    consume: async (tx: Db, currentOrigin: unknown): Promise<Decision> => {
      if (decision.status !== 'allowed') return decision
      if (localLegacy) return currentOrigin == null ? localStanding(tx, scope) : denied()
      if (!original || !matchesActorAuthorityReference(currentOrigin, original)) return denied()
      if (decision.entitlements.kind === 'local') return localStanding(tx, scope)
      return actorContext ? consumeActorHumanAuthority(tx, actorContext) : denied()
    },
  })
}

/** Save only stable source references after consuming the actual caller's original receipt. */
export const captureSavedActorAuthority = async (
  tx: Db, scope: SavedActorAuthorityScope, actor: AuthorizedActionContext,
): Promise<{ decision: Decision; origin?: Prisma.InputJsonValue }> => {
  if (!matchesScope(actor, scope)) return { decision: denied() }
  const organization = await tx.organization.findUnique({ where: { id: scope.organizationId },
    select: { externalOrgId: true } })
  const decision = organization?.externalOrgId ? await consumeActorHumanAuthority(tx, actor)
    : actor.actionContext.uoaIdentity ? denied() : await localStanding(tx, scope)
  return decision.status === 'allowed' ? { decision,
    origin: captureActorAuthorityReference(actor) as unknown as Prisma.InputJsonValue } : { decision }
}
