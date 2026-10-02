import { isAdminActor } from '@nessie/schemas'
import { channelInTeamWhere, projectInTeamWhere, selectedTeamIdOf } from '@nessie/db'

import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext, ThoughtAudienceType } from '@nessie/schemas'

/**
 * Memory capture takes its audience from client-supplied `channelId` / `teamId`
 * / `projectId`. Resolving those into an audience id is pure string handling, so
 * without this check any member could write a memory into a channel, team or
 * project they do not belong to — poisoning what agents later recall for people
 * who do belong to it.
 *
 * Returns null when the actor may write to that audience, or an error code.
 */
export const checkThoughtAudienceAccess = async (
  prisma: PrismaClient,
  actorContext: AuthorizedActionContext,
  audience: { audienceType: ThoughtAudienceType; audienceId: string },
): Promise<'AUDIENCE_FORBIDDEN' | null> => {
  const organizationId = actorContext.tenant.organizationId
  const userId = actorContext.actor.actorId

  // Only user actors reach this route; an agent writes memories through the
  // worker with its own resolved scopes.
  if (actorContext.actor.actorType !== 'user') return null
  // An org owner reaches every scope of the selected team, and no other team's.
  const isAdmin = isAdminActor(actorContext)
  const teamId = selectedTeamIdOf(actorContext.tenant)

  switch (audience.audienceType) {
    case 'user':
      // A private memory may only be filed against the actor themselves.
      return isAdmin || audience.audienceId === userId ? null : 'AUDIENCE_FORBIDDEN'
    case 'organization':
      return isAdmin || audience.audienceId === organizationId ? null : 'AUDIENCE_FORBIDDEN'
    case 'channel': {
      const channel = await prisma.channel.count({
        where: {
          id: audience.audienceId,
          organizationId,
          ...channelInTeamWhere(teamId),
          ...(isAdmin ? {} : { OR: [{ visibility: 'public' }, { members: { some: { userId } } }] }),
        },
      })
      return channel > 0 ? null : 'AUDIENCE_FORBIDDEN'
    }
    case 'team': {
      if (audience.audienceId !== teamId) return 'AUDIENCE_FORBIDDEN'
      if (isAdmin) return null
      const team = await prisma.teamMember.count({
        where: {
          teamId: audience.audienceId,
          userId,
          team: { project: { organizationId } },
        },
      })
      return team > 0 ? null : 'AUDIENCE_FORBIDDEN'
    }
    case 'project': {
      const project = await prisma.project.count({
        where: {
          id: audience.audienceId,
          organizationId,
          deletedAt: null,
          AND: [projectInTeamWhere(teamId)],
          ...(isAdmin ? {} : { members: { some: { userId } } }),
        },
      })
      return project > 0 ? null : 'AUDIENCE_FORBIDDEN'
    }
  }
}
