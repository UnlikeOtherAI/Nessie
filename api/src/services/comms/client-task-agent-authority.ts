import { channelInTeamWhere, teamViewerOf } from '@nessie/db'
import { isProjectAccessibleToUser } from '@nessie/team-admin'
import { isAdminRole, sharedAgentDmKey, type AuthorizedActionContext,
  type CommsContactAgentRequest } from '@nessie/schemas'
import type { PrismaClient } from '@prisma/client'

/**
 * Internal Task work needs a human's own conversation with the agent, not an outbound customer channel: a bound
 * project conversation they may read, whose project the Task joins, or their own direct conversation with the
 * agent in this team, whose Task joins the team's root project. Writes from either still pass the worker's
 * project write destination, decided on requester authority after a private read.
 */
export const clientTaskAgentProject = async (prisma: PrismaClient, request: CommsContactAgentRequest,
  sponsor: AuthorizedActionContext, threadId: string, requiresGrant = true): Promise<string | null> => {
  const teamId = sponsor.tenant.teamId
  if (!teamId) return null
  const [agent, thread, team] = await Promise.all([
    prisma.agent.findUnique({ where: { id: request.agentId }, select: { toolPolicy: true } }),
    prisma.thread.findFirst({ where: { id: threadId, channel: { organizationId: sponsor.tenant.organizationId,
      AND: [channelInTeamWhere(teamId, teamViewerOf(sponsor))], projectId: { not: null },
      deletedAt: null, archivedAt: null, agentBindings: { some: { agentId: request.agentId } } } },
    select: { channelId: true, channel: { select: { projectId: true, type: true, dmKey: true,
      systemChannelType: true, members: { select: { userId: true } } } } } }),
    prisma.team.findUnique({ where: { id: teamId }, select: { projectId: true } }),
  ])
  const policy = agent?.toolPolicy
  const granted = policy && typeof policy === 'object' && !Array.isArray(policy) && policy['clients_tasks'] === true
  if ((requiresGrant && !granted)
    || !thread?.channel.projectId || request.actorContext.actionContext.channelId !== thread.channelId) return null
  const { channel } = thread
  const projectId = thread.channel.projectId
  if (channel.type === 'dm') {
    // The key names this person, this team and this agent, and the person is its only member.
    const ownDm = !channel.systemChannelType && channel.dmKey === sharedAgentDmKey({
      organizationId: sponsor.tenant.organizationId, teamId, userId: sponsor.actor.actorId, agentId: request.agentId })
      && channel.members.length === 1 && channel.members[0]?.userId === sponsor.actor.actorId
    return ownDm && team?.projectId === projectId ? projectId : null
  }
  const allowed = await isProjectAccessibleToUser(prisma, { organizationId: sponsor.tenant.organizationId, teamId,
    userId: sponsor.actor.actorId, isOrganizationAdmin: sponsor.actor.roles?.some(isAdminRole) ?? false },
  projectId)
  return allowed ? projectId : null
}

/**
 * The same conversation rule for `clients_tasks_read`, which needs no `clients_tasks` grant: its caller has
 * already required a Clients channel row that still stands, because an agent's Clients access is its rows.
 */
export const clientTaskReadProject = (prisma: PrismaClient, request: CommsContactAgentRequest,
  sponsor: AuthorizedActionContext, threadId: string): Promise<string | null> =>
  clientTaskAgentProject(prisma, request, sponsor, threadId, false)
