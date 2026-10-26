import type { PrismaClient } from '@prisma/client'
import { consumeActorHumanAuthority, resolveLiveEntitlementDecision } from '@nessie/runtime'
import type { AuthorizedActionContext, UoaSessionIdentity } from '@nessie/schemas'

export type ConnectionDirectoryViewer = {
  organizationId: string
  /** The selected team: only its team account is listed (docs/standards/team-model.md). */
  teamId: string
  userId: string
  uoaIdentity?: UoaSessionIdentity
  sourceActor?: AuthorizedActionContext
}

/** Shared by Settings and conversational discovery. Never selects a key reference. */
export const listCloudBrowserConnectionMetadata = async (
  prisma: PrismaClient,
  input: ConnectionDirectoryViewer,
) => {
  const actor = input.sourceActor
  if (actor && (actor.tenant.organizationId !== input.organizationId
    || (actor.tenant.teamId ?? actor.actionContext.teamId) !== input.teamId
    || (actor.actionContext.effectiveUserId
      ?? (actor.actor.actorType === 'user' ? actor.actor.actorId : undefined)) !== input.userId)) {
    throw new Error('Browser account access is no longer available.')
  }
  const organization = await prisma.organization.findUnique({ where: { id: input.organizationId },
    select: { externalOrgId: true } })
  const decision = organization?.externalOrgId
    ? actor ? await consumeActorHumanAuthority(prisma, actor) : { status: 'denied' as const }
    : await resolveLiveEntitlementDecision(prisma, input)
  if (decision.status === 'expired') throw new Error('Browser account access could not be checked.')
  if (decision.status === 'unavailable') throw new Error('Browser account access could not be checked.')
  if (decision.status === 'denied') throw new Error('Browser account access is no longer available.')
  const entitlement = decision.entitlements
  const membership = entitlement.kind === 'local'
    ? await prisma.organizationMember.findUnique({
        where: { organizationId_userId: { organizationId: input.organizationId, userId: input.userId } },
        select: { role: true },
      })
    : null
  const role = entitlement.kind === 'uoa' ? entitlement.organizationRole : membership?.role
  const canManageOrganization = role === 'owner' || role === 'admin'
  return prisma.cloudBrowserConnection.findMany({
    where: {
      organizationId: input.organizationId,
      OR: [
        { scope: 'organization' },
        { scope: 'user', userId: input.userId },
        {
          scope: 'team',
          teamId: input.teamId,
          ...(canManageOrganization ? {} : entitlement.kind === 'uoa'
            ? (entitlement.teamIds.includes(input.teamId) ? {} : { id: { in: [] } })
            : { team: { members: { some: { userId: input.userId } } } }),
        },
      ],
    },
    select: {
      id: true, scope: true, userId: true, teamId: true, projectId: true,
      status: true, healthReason: true, healthDetail: true, createdAt: true,
    },
    orderBy: [{ scope: 'asc' }, { createdAt: 'asc' }],
  })
}
