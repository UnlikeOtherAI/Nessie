import type { Prisma } from '@prisma/client'
import { consumeActorHumanAuthority } from '@nessie/runtime'
import type { AuthorizedActionContext } from '@nessie/schemas'

export class ProjectCreationAccessError extends Error {
  readonly statusCode: number
  constructor(readonly status: 'denied' | 'unavailable') {
    super(status === 'unavailable'
      ? 'Team membership could not be checked. Try again shortly.'
      : 'You are not allowed to create a project in that team')
    this.statusCode = status === 'unavailable' ? 503 : 403
  }
}

/** Consume original human authority in the transaction that creates the project. */
export const requireProjectCreationAuthority = async (
  tx: Prisma.TransactionClient,
  input: { organizationId: string; teamId: string; userId: string; sourceActor?: AuthorizedActionContext },
): Promise<void> => {
  const [organization, user] = await Promise.all([
    tx.organization.findUnique({ where: { id: input.organizationId }, select: { externalOrgId: true } }),
    tx.user.findUnique({ where: { id: input.userId }, select: { uoaSub: true } }),
  ])
  if (!organization || !user) throw new ProjectCreationAccessError('denied')
  if (organization.externalOrgId) {
    const actor = input.sourceActor
    const human = actor?.actionContext.effectiveUserId
      ?? (actor?.actor.actorType === 'user' ? actor.actor.actorId : undefined)
    if (!user.uoaSub || !actor || human !== input.userId || actor.tenant.organizationId !== input.organizationId
      || (actor.tenant.teamId ?? actor.actionContext.teamId) !== input.teamId) {
      throw new ProjectCreationAccessError('denied')
    }
    const current = await consumeActorHumanAuthority(tx, actor)
    if (current.status !== 'allowed') {
      throw new ProjectCreationAccessError(current.status === 'denied' ? 'denied' : 'unavailable')
    }
    if (current.entitlements.kind !== 'uoa' || current.entitlements.userId !== input.userId
      || current.entitlements.organizationId !== input.organizationId
      || !current.entitlements.teamIds.includes(input.teamId)) throw new ProjectCreationAccessError('denied')
    return
  }
  // Only unbound local installs own these memberships; SSO references never fall back to them.
  if (user.uoaSub) throw new ProjectCreationAccessError('denied')
  const [teamMember, organizationMember] = await Promise.all([
    tx.teamMember.findUnique({ where: { teamId_userId: { teamId: input.teamId, userId: input.userId } },
      select: { id: true } }),
    tx.organizationMember.findUnique({
      where: { organizationId_userId: { organizationId: input.organizationId, userId: input.userId } },
      select: { deactivatedAt: true, role: true },
    }),
  ])
  if (!organizationMember || organizationMember.deactivatedAt
    || (!teamMember && organizationMember.role !== 'owner' && organizationMember.role !== 'admin')) {
    throw new ProjectCreationAccessError('denied')
  }
}
