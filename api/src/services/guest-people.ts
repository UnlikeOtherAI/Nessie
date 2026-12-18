import type { PrismaClient } from '@prisma/client'
import { guestReachOf, selectedTeamIdOf } from '@nessie/db'
import type { AuthorizedActionContext } from '@nessie/schemas'
import type { LivePersonDisplayResolver } from '@nessie/team-admin'

import { personDisplayScopeOf } from '../lib/viewer-scope.js'
import { guestEligibleProjectWhere } from './guest-setup.js'

/**
 * The people a picker offers around project guests
 * (docs/plans/2026-12-17-project-guests): a guest picks from the people of
 * their projects only; a member also sees the team's guests, who are not on
 * the team roster. Whether a ticket may go to one is still decided per project
 * (`ticketRecipientsForActor`).
 */
export const listGuestPickerPeople = async (
  prisma: PrismaClient,
  personDisplays: LivePersonDisplayResolver,
  actorContext: AuthorizedActionContext,
): Promise<{ id: string; displayName: string | null }[]> => {
  const reach = guestReachOf(actorContext.tenant)
  const teamId = reach?.teamId ?? selectedTeamIdOf(actorContext.tenant)
  const rows = await prisma.projectMember.findMany({
    where: reach
      ? { projectId: { in: [...reach.projectIds] }, project: guestEligibleProjectWhere(teamId) }
      : { project: guestEligibleProjectWhere(teamId), user: { guestSetups: { some: { teamId } } } },
    select: { userId: true },
    distinct: ['userId'],
  })
  if (rows.length === 0) return []
  const people = await personDisplays.resolve(prisma, {
    ...personDisplayScopeOf(actorContext), userIds: rows.map((row) => row.userId),
  })
  return people.filter((person) => (person.lifecycle ?? 'ACTIVE') === 'ACTIVE')
    .map((person) => ({ id: person.userId, displayName: person.displayName }))
}
