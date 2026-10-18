import type { Prisma, PrismaClient } from '@prisma/client'
import { consumeActorHumanAuthority } from '@nessie/runtime'
import type { AuthorizedActionContext } from '@nessie/schemas'

export type CallActorScope = {
  organizationId: string
  teamId: string
  userId: string
  sourceActor?: AuthorizedActionContext
}

export class CallAuthorityError extends Error {
  constructor(readonly status: 'denied' | 'unavailable') { super(`Call authority ${status}`) }
}

/** Consume the original caller, including under a call mutation lock. No HTTP. */
export const consumeCallActorAuthority = async (
  prisma: PrismaClient | Prisma.TransactionClient, input: CallActorScope,
): Promise<'local' | 'uoa'> => {
  const team = await prisma.team.findFirst({ where: { id: input.teamId,
    project: { organizationId: input.organizationId } }, select: {
    externalOrgId: true, externalTeamId: true, project: { select: {
      organization: { select: { externalOrgId: true } },
    } },
  } })
  if (!team) throw new CallAuthorityError('denied')
  if (input.sourceActor) {
    const actor = input.sourceActor
    const userId = actor.actionContext.effectiveUserId
      ?? (actor.actor.actorType === 'user' ? actor.actor.actorId : undefined)
    if (userId !== input.userId || actor.tenant.organizationId !== input.organizationId
      || (actor.tenant.teamId ?? actor.actionContext.teamId) !== input.teamId) throw new CallAuthorityError('denied')
  }
  const externalOrgId = team.project.organization.externalOrgId
  if (externalOrgId) {
    const actor = input.sourceActor
    const userId = actor?.actionContext.effectiveUserId
      ?? (actor?.actor.actorType === 'user' ? actor.actor.actorId : undefined)
    if (!actor || userId !== input.userId || actor.tenant.organizationId !== input.organizationId
      || (actor.tenant.teamId ?? actor.actionContext.teamId) !== input.teamId
      || team.externalOrgId !== externalOrgId || !team.externalTeamId) throw new CallAuthorityError('denied')
    const decision = await consumeActorHumanAuthority(prisma, actor)
    if (decision.status !== 'allowed') throw new CallAuthorityError(
      decision.status === 'unavailable' ? 'unavailable' : 'denied')
    if (decision.entitlements.kind !== 'uoa' || !decision.entitlements.teamIds.includes(input.teamId)) {
      throw new CallAuthorityError('denied')
    }
    return 'uoa'
  }
  if (team.externalOrgId || team.externalTeamId || input.sourceActor?.actionContext.uoaIdentity) {
    throw new CallAuthorityError('denied')
  }
  const member = await prisma.organizationMember.findFirst({ where: {
    organizationId: input.organizationId, userId: input.userId, deactivatedAt: null,
    user: { uoaSub: null },
  }, select: { role: true } })
  if (!member?.role || input.sourceActor && !await prisma.teamMember.findFirst({
    where: { teamId: input.teamId, userId: input.userId }, select: { id: true },
  })) throw new CallAuthorityError('denied')
  return 'local'
}
