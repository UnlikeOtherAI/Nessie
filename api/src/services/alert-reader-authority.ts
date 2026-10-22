import type { Prisma, PrismaClient } from '@prisma/client'
import { consumeActorHumanAuthority } from '@nessie/runtime'
import type { AuthorizedActionContext } from '@nessie/schemas'
import type { UserAlertReaderAuthority } from '@nessie/db'
import { UoaSessionAdmissionError } from './uoa-session-admission.js'

export type AlertReaderInput = {
  organizationId: string
  teamId: string
  userId: string
  sourceActor?: AuthorizedActionContext
}

/** Consume the request's existing app-owned receipt; no HTTP or later-login reconstruction. */
export const consumeAlertReaderAuthority = async (
  prisma: PrismaClient | Prisma.TransactionClient, input: AlertReaderInput,
): Promise<UserAlertReaderAuthority | undefined> => {
  const organization = await prisma.organization.findUnique({ where: { id: input.organizationId },
    select: { externalOrgId: true } })
  if (!organization) throw new UoaSessionAdmissionError('refused')
  const actor = input.sourceActor
  if (!actor) {
    if (organization.externalOrgId) throw new UoaSessionAdmissionError('refused')
    return undefined // The query still requires current unbound local membership.
  }
  const effectiveUserId = actor.actionContext.effectiveUserId
    ?? (actor.actor.actorType === 'user' ? actor.actor.actorId : undefined)
  if (effectiveUserId !== input.userId || actor.tenant.organizationId !== input.organizationId
    || (actor.tenant.teamId ?? actor.actionContext.teamId) !== input.teamId) {
    throw new UoaSessionAdmissionError('refused')
  }
  const decision = await consumeActorHumanAuthority(prisma, actor)
  if (decision.status !== 'allowed') throw new UoaSessionAdmissionError(
    decision.status === 'unavailable' || decision.status === 'expired' ? 'unavailable' : 'refused')
  const live = decision.entitlements
  if (live.organizationId !== input.organizationId || live.userId !== input.userId) {
    throw new UoaSessionAdmissionError('refused')
  }
  if (!organization.externalOrgId) {
    if (live.kind !== 'local') throw new UoaSessionAdmissionError('refused')
    return undefined
  }
  if (live.kind !== 'uoa' || !live.teamIds.includes(input.teamId)) throw new UoaSessionAdmissionError('refused')
  return { organizationId: input.organizationId, userId: input.userId,
    teamId: input.teamId, organizationRole: live.organizationRole }
}
