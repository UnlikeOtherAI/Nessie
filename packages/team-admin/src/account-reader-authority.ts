import type { PrismaClient } from '@prisma/client'
import { consumeActorHumanAuthority } from '@nessie/runtime'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { UoaRosterUnavailableError } from './uoa-org-roster.js'

export type AccountReader = {
  organizationId: string
  teamId: string
  userId: string
  actorContext?: AuthorizedActionContext
  isManager?: boolean
}

/** Account and mail readers consume the original admission, never copied memberships. */
export const resolveAccountReaderAuthority = async (
  prisma: PrismaClient,
  viewer: AccountReader,
): Promise<{ organizationAllowed: boolean; teamIds: string[] }> => {
  const denied = { organizationAllowed: false, teamIds: [] }
  const organization = await prisma.organization.findUnique({ where: { id: viewer.organizationId },
    select: { externalOrgId: true } })
  if (!organization) return denied
  if (organization.externalOrgId) {
    const actor = viewer.actorContext
    if (!actor) throw new UoaRosterUnavailableError('The original request admission is unavailable.')
    const userId = actor.actionContext.effectiveUserId
      ?? (actor.actor.actorType === 'user' ? actor.actor.actorId : null)
    if (actor.tenant.organizationId !== viewer.organizationId || actor.tenant.teamId !== viewer.teamId
      || userId !== viewer.userId) return denied
    const decision = await consumeActorHumanAuthority(prisma, actor)
    if (decision.status === 'unavailable' || decision.status === 'expired') {
      throw new UoaRosterUnavailableError('The original request admission needs to be refreshed.')
    }
    if (decision.status !== 'allowed' || decision.entitlements.kind !== 'uoa'
      || !decision.entitlements.teamIds.includes(viewer.teamId)) return denied
    return { organizationAllowed: true, teamIds: [viewer.teamId] }
  }
  const member = await prisma.organizationMember.findUnique({
    where: { organizationId_userId: { organizationId: viewer.organizationId, userId: viewer.userId } },
    select: { deactivatedAt: true },
  })
  if (!member || member.deactivatedAt) return denied
  const membership = await prisma.teamMember.findFirst({
    where: { teamId: viewer.teamId, userId: viewer.userId,
      team: { project: { organizationId: viewer.organizationId } } }, select: { teamId: true },
  })
  return { organizationAllowed: true, teamIds: membership || viewer.isManager ? [viewer.teamId] : [] }
}
