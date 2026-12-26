import type { UoaAssuranceResolver } from '@nessie/runtime'
import type { AuthorizedActionContext } from '@nessie/schemas'
import type { PrismaClient } from '@prisma/client'

import { consumeTeamMembershipSnapshot, prepareTeamMembershipSnapshot } from './team-membership-snapshot.js'

/** Who is in the team now, for every read of its calendars, and the refusal when the reader is not. */

export class TeamCalendarAccessError extends Error {
  constructor(readonly status: 'denied' | 'unavailable') {
    super(status === 'denied' ? 'You are not in this team.' : 'The team could not be checked. Try again shortly.')
    this.name = 'TeamCalendarAccessError'
  }
}

export type TeamPerson = { userId: string; displayName: string | null }

/** The team's current people: UOA's roster on a bound organisation, the local one otherwise. */
export const currentTeamPeople = async (
  prisma: PrismaClient,
  actorContext: AuthorizedActionContext,
  scope: { organizationId: string; teamId: string },
  resolver?: UoaAssuranceResolver,
): Promise<TeamPerson[]> => {
  const organization = await prisma.organization.findUnique({
    where: { id: scope.organizationId }, select: { externalOrgId: true },
  })
  if (!organization) throw new TeamCalendarAccessError('denied')
  if (organization.externalOrgId) {
    try {
      const snapshot = await prepareTeamMembershipSnapshot(prisma, actorContext, resolver)
      const members = await consumeTeamMembershipSnapshot(prisma, snapshot, scope)
      // The calendar is the whole team's; a guest is in only their projects.
      return members.filter((member) => !member.guest)
        .map((member) => ({ userId: member.userId, displayName: member.displayName ?? null }))
    } catch (error) {
      const status = (error as { status?: unknown }).status
      if (status === 'denied' || status === 'unavailable') throw new TeamCalendarAccessError(status)
      throw error
    }
  }
  const rows = await prisma.teamMember.findMany({
    where: {
      teamId: scope.teamId,
      user: { organizationMembers: { some: { organizationId: scope.organizationId, deactivatedAt: null } } },
    },
    orderBy: { createdAt: 'asc' },
    select: { userId: true, user: { select: { displayName: true } } },
  })
  const people = new Map(rows.map((row) => [row.userId, { userId: row.userId, displayName: row.user.displayName }]))
  return [...people.values()]
}
