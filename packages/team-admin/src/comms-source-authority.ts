import { Prisma, type PrismaClient } from '@prisma/client'
import { captureSavedActorAuthority, prepareSavedActorAuthority,
  type HumanAuthorityAdmission, type ResolveLiveEntitlementsDeps } from '@nessie/runtime'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { consumeTeamMembershipSnapshot, prepareTeamMembershipSnapshot, TeamMembershipSnapshotError } from './team-membership-snapshot.js'

export type CommsSourceAuthorityDeps = ResolveLiveEntitlementsDeps & { humanAuthority?: HumanAuthorityAdmission }
export type CommsSourceScope = { organizationId: string; teamId: string; userId: string }
export class CommsSourceAuthorityError extends Error {
  constructor(readonly status: 'denied' | 'unavailable') { super(`Clients source authority ${status}`) }
}

/** Explicit saves consume the actual authorizer; local legacy callers retain local checks. */
export const captureCommsSourceAuthority = async (
  tx: Prisma.TransactionClient, scope: CommsSourceScope, actor?: AuthorizedActionContext,
): Promise<Prisma.InputJsonValue | typeof Prisma.DbNull> => {
  if (!actor) {
    const organization = await tx.organization.findUnique({ where: { id: scope.organizationId },
      select: { externalOrgId: true } })
    if (!organization || organization.externalOrgId) throw new CommsSourceAuthorityError('denied')
    return Prisma.DbNull
  }
  const captured = await captureSavedActorAuthority(tx, scope, actor)
  if (captured.decision.status !== 'allowed' || !captured.origin) throw new CommsSourceAuthorityError(
    captured.decision.status === 'unavailable' ? 'unavailable' : 'denied')
  return captured.origin
}

/** A target roster is read as the saved authorizer, never by impersonating the target. */
export const prepareCommsSourceAuthority = async (
  prisma: PrismaClient, scope: CommsSourceScope, origin: unknown, deps: CommsSourceAuthorityDeps,
  targetMembership = false,
) => {
  const prepared = await prepareSavedActorAuthority(prisma, { ...scope, origin }, deps.humanAuthority)
  if (prepared.decision.status !== 'allowed') throw new CommsSourceAuthorityError(
    prepared.decision.status === 'unavailable' ? 'unavailable' : 'denied')
  const allowed = prepared.decision
  const prepareMembers = async () => targetMembership && allowed.entitlements.kind === 'uoa' && prepared.actorContext
    ? await prepareTeamMembershipSnapshot(prisma, prepared.actorContext, deps.assuranceResolver) : undefined
  let members
  try { members = await prepareMembers() } catch (error) {
    if (error instanceof TeamMembershipSnapshotError) throw new CommsSourceAuthorityError(error.status)
    throw error
  }
  return async (tx: Prisma.TransactionClient, currentOrigin: unknown) => {
    const decision = await prepared.consume(tx, currentOrigin)
    if (decision.status !== 'allowed') throw new CommsSourceAuthorityError(
      decision.status === 'unavailable' || decision.status === 'expired' ? 'unavailable' : 'denied')
    return { decision, members: members ? await consumeTeamMembershipSnapshot(tx, members, scope) : undefined }
  }
}
