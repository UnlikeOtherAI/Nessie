import type { PrismaClient } from '@prisma/client'
import { isSelectedTeam, projectInTeamWhere, selectedTeamIdOf, teamViewerOf } from '@nessie/db'
import { AppCustomAudienceSchema, type AuthorizedActionContext } from '@nessie/schemas'
import { listLiveTeamPeople } from '@nessie/team-admin'
import { resolveMcpUserAccess } from '../mcp-user-access.js'
import { AppConnectError, APP_CONNECT_ERROR_CODES } from './app-connect-errors.js'

const refuse = (): never => {
  throw new AppConnectError(APP_CONNECT_ERROR_CODES.CONNECT_FORBIDDEN, 'Choose people and projects in your current team.')
}

/** Store only recipient references. Project and team membership remains live. */
export async function customAudienceFields(prisma: PrismaClient, actor: AuthorizedActionContext, selection: unknown) {
  const teamId = selectedTeamIdOf(actor.tenant)
  const parsed = AppCustomAudienceSchema.safeParse(selection)
  if (!isSelectedTeam(teamId) || actor.actor.actorType !== 'user' || !parsed.success) return refuse()
  const organizationId = actor.tenant.organizationId
  const access = await resolveMcpUserAccess(prisma, organizationId, actor.actor.actorId, teamId, undefined, actor)
  if (!access.organizationAuthorized || !access.teamIds.includes(teamId)) return refuse()
  const userIds = [...new Set(parsed.data.userIds)].sort()
  const projectIds = [...new Set(parsed.data.projectIds)].sort()
  const [users, projects] = await Promise.all([
    userIds.length ? listLiveTeamPeople(prisma, { organizationId, teamId,
      uoaIdentity: actor.actionContext.uoaIdentity }) : [],
    projectIds.length ? prisma.project.findMany({ where: { organizationId,
      ...projectInTeamWhere(teamId, teamViewerOf(actor)),
      deletedAt: null, id: { in: projectIds } }, select: { id: true } }) : [],
  ])
  if (userIds.some(id => !users.some(user => user.userId === id))
    || projects.length !== projectIds.length || projectIds.some(id => !access.projectIds.includes(id))) return refuse()
  return { audienceTeamId: teamId, audienceUserIds: userIds, audienceProjectIds: projectIds,
    audienceAllProjects: parsed.data.allProjects }
}
