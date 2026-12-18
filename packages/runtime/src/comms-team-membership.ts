import type { Prisma, PrismaClient } from '@prisma/client'
import { isFullUoaRole } from '@nessie/schemas'

/**
 * Who reads a channel: a Personal one only its owner, a Team one everyone in
 * the team, and one set up before audiences existed (null) whoever it does
 * not restrict or has granted. Every comparison with the nullable `audience`
 * is guarded by `audience IS NOT NULL`, because callers also use this inside
 * Prisma's `every`, which compiles to `NOT EXISTS (… WHERE NOT condition)`: a
 * condition that is NULL instead of false would admit the row.
 */
export const commsEndpointAudienceWhere = (userId: string): Prisma.CommsEndpointWhereInput => ({
  smsAllocations: { none: { personalOwnerSub: { not: null }, messagingSharedAt: null } },
  OR: [
    { AND: [{ audience: { not: null } }, { audience: 'personal' }, { personalOwnerUserId: userId }] },
    // Personal Outbox sender bindings belong to their owner for sending; replied threads appear in Clients › Inbox.
    { AND: [
      { audience: { not: null } },
      { audience: 'personal' },
      { externalAccountId: { startsWith: 'outbox-private:' } },
    ] },
    { AND: [{ audience: { not: null } }, { audience: 'team' }] },
    { audience: null, OR: [{ grantRequired: false }, { grants: { some: { userId } } }] },
  ],
})

/**
 * Whether a person reads Clients inside this team: a live member of it. In an
 * organisation bound to UnlikeOtherAI the authority is the team roles UOA
 * returned for this request (`uoaTeamRoles`, fetched at admission) against
 * the team's stable binding — never a local membership copy; a caller without
 * those roles is refused there. An unbound install asks its own membership.
 * The API's Clients reads and the Clients arm of `canAccessAttachment` both
 * ask this, so a conversation and its files close together
 * (docs/standards/team-model.md).
 */
export const isLiveCommsTeamMember = async (
  prisma: PrismaClient | Prisma.TransactionClient,
  input: {
    organizationId: string
    teamId: string
    userId: string
    uoaTeamRoles?: Record<string, string> | undefined
  },
): Promise<boolean> => {
  const org = await prisma.organization.findUnique({
    where: { id: input.organizationId },
    select: { externalOrgId: true },
  })
  if (!org) return false
  if (org.externalOrgId) {
    // A team with any role other than a full one (a guest's) is not membership.
    const externalTeamIds = Object.entries(input.uoaTeamRoles ?? {})
      .flatMap(([teamId, role]) => isFullUoaRole(role) ? [teamId] : [])
    if (externalTeamIds.length === 0) return false
    const team = await prisma.team.findFirst({
      where: { id: input.teamId, externalOrgId: org.externalOrgId, externalTeamId: { in: externalTeamIds } },
      select: { id: true },
    })
    return team !== null
  }
  const membership = await prisma.teamMember.findFirst({
    where: {
      teamId: input.teamId,
      userId: input.userId,
      team: { project: { organizationId: input.organizationId } },
      user: { organizationMembers: { some: { organizationId: input.organizationId, deactivatedAt: null } } },
    },
    select: { teamId: true },
  })
  return membership !== null
}
