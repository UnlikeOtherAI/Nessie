import { prepareTeamMembershipSnapshot, consumeTeamMembershipSnapshot, TeamMembershipSnapshotError } from '@nessie/team-admin'
import type { BuiltinToolRuntimeContext } from '../tool-types.js'
import { HumanAuthorityDeferredError } from '../human-authority.js'

export type PublicationReader = { userId: string; role: string; uoaMembershipVerified: boolean }

/** Read audience facts as the actual author; never sign as a prospective reader. */
export const readPublicationTeamAudience = async (
  context: Pick<BuiltinToolRuntimeContext, 'prisma' | 'actorContext' | 'uoaAssuranceResolver'>,
  organizationId: string, teamId: string,
): Promise<PublicationReader[]> => {
  const organization = await context.prisma.organization.findUnique({ where: { id: organizationId },
    select: { externalOrgId: true } })
  if (!organization) throw new HumanAuthorityDeferredError('denied')
  if (!organization.externalOrgId) {
    const members = await context.prisma.organizationMember.findMany({ where: { organizationId,
      deactivatedAt: null, user: { uoaSub: null, teamMembers: { some: { teamId } } } },
    select: { role: true, userId: true } })
    if (members.some(member => !member.role)) throw new HumanAuthorityDeferredError('denied')
    return members.map(member => ({ userId: member.userId, role: member.role!, uoaMembershipVerified: false }))
  }
  const actor = context.actorContext
  if (actor.tenant.organizationId !== organizationId
    || (actor.tenant.teamId ?? actor.actionContext.teamId) !== teamId) {
    throw new HumanAuthorityDeferredError('denied')
  }
  try {
    const receipt = await prepareTeamMembershipSnapshot(context.prisma, actor, context.uoaAssuranceResolver)
    return await context.prisma.$transaction(tx => consumeTeamMembershipSnapshot(tx, receipt,
      { organizationId, teamId }))
  } catch (error) {
    throw new HumanAuthorityDeferredError(error instanceof TeamMembershipSnapshotError ? error.status : 'unavailable')
  }
}
