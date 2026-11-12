import { isAdminActor, isAdminRole } from '@nessie/schemas'
import { resolveOriginalActorEntitlements } from '@nessie/runtime'
import { channelInTeamWhere, isSelectedTeam, projectInTeamWhere, selectedTeamIdOf } from '@nessie/db'

import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext, ThoughtAudienceType } from '@nessie/schemas'

/**
 * Memory capture takes its audience from client-supplied `channelId` / `teamId`
 * / `projectId`. Resolving those into an audience id is pure string handling, so
 * without this check any member could write a memory into a channel, team or
 * project they do not belong to — poisoning what agents later recall for people
 * who do belong to it.
 *
 * The selected team (`tenant.teamId`) comes first, for an organisation owner
 * too: the audience, and the project the memory is filed under, must both be
 * inside it (docs/standards/team-model.md). A memory is then recalled only in
 * that team.
 *
 * Returns null when the actor may write to that audience, or an error code.
 */
export const checkThoughtAudienceAccess = async (
  prisma: PrismaClient,
  actorContext: AuthorizedActionContext,
  audience: { audienceType: ThoughtAudienceType; audienceId: string },
  /** The project the memory is filed under, when it names one. */
  placement: { projectId?: string | null | undefined } = {},
): Promise<'AUDIENCE_FORBIDDEN' | null> => {
  const organizationId = actorContext.tenant.organizationId
  const userId = actorContext.actor.actorId
  const teamId = selectedTeamIdOf(actorContext.tenant)

  // Only user actors reach this route; an agent writes memories through the
  // worker with its own resolved scopes.
  if (actorContext.actor.actorType !== 'user') return null
  if (!isSelectedTeam(teamId)) return 'AUDIENCE_FORBIDDEN'
  const live = await resolveOriginalActorEntitlements(prisma, actorContext)
  if (live.kind === 'denied' || live.organizationId !== organizationId || live.userId !== userId
    || (live.kind === 'uoa' && !live.teamIds.includes(teamId))) return 'AUDIENCE_FORBIDDEN'
  if (placement.projectId) {
    const filed = await prisma.project.count({
      where: { id: placement.projectId, organizationId, deletedAt: null, AND: [projectInTeamWhere(teamId)] },
    })
    if (filed === 0) return 'AUDIENCE_FORBIDDEN'
  }
  // An org owner reaches every scope of the selected team, and no other team's.
  const isAdmin = live.kind === 'uoa' ? isAdminRole(live.organizationRole) : isAdminActor(actorContext)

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
          deletedAt: null,
          AND: [
            channelInTeamWhere(teamId),
            { OR: [{ projectId: null }, { project: { is: { deletedAt: null } } }] },
            // Clients owns these rooms; arbitrary channel-memory capture must
            // not bypass its account-bound disclosure and write authority.
            { OR: [{ systemChannelType: null }, { systemChannelType: { not: 'client_channel' } }] },
          ],
          OR: [
            { type: 'standard', systemChannelType: null, ...(isAdmin ? {} : { visibility: 'public' as const }) },
            { members: { some: { userId } } },
          ],
        },
      })
      return channel > 0 ? null : 'AUDIENCE_FORBIDDEN'
    }
    case 'team': {
      if (audience.audienceId !== teamId) return 'AUDIENCE_FORBIDDEN'
      if (live.kind === 'uoa') return null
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
