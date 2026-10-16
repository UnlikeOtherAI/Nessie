import type { PrismaClient } from '@prisma/client'
import type { UserAlertTeamProductScope } from './user-alert-authority.js'
import { channelInTeamWhere, projectInTeamWhere } from './team-scope.js'

/**
 * Product-owned alert scopes for local team IDs already validated by the
 * caller. This derives project and execution-home references only; it does
 * not establish UOA membership or authorize a team.
 */
export const listUserAlertTeamProductScopes = async (
  prisma: Pick<PrismaClient, 'project' | 'thread' | 'taskSet'>,
  organizationId: string,
  localTeamIds: readonly string[],
): Promise<UserAlertTeamProductScope[]> => Promise.all(localTeamIds.map(async (teamId) => {
  const [projects, threads] = await Promise.all([
    prisma.project.findMany({
      where: { organizationId, ...projectInTeamWhere(teamId) },
      select: { id: true },
    }),
    prisma.thread.findMany({
      where: { channel: { is: {
        organizationId,
        ...channelInTeamWhere(teamId),
      } } },
      select: { id: true },
    }),
  ])
  const taskSets = threads.length === 0 ? [] : await prisma.taskSet.findMany({
    where: { organizationId, executionThreadId: { in: threads.map(({ id }) => id) } },
    select: { id: true },
  })
  return {
    projectIds: projects.map(({ id }) => id),
    taskSetIds: taskSets.map(({ id }) => id),
    teamId,
  }
}))
