import { Prisma, type PrismaClient } from '@prisma/client'
import { parseAgentId, parseOrganizationId, parseTeamId, type WsScope } from '@nessie/schemas'

import type { GuestReach, TeamReach } from './team-reach.js'

/**
 * The team boundary, as the one Prisma fragment every access predicate
 * composes (docs/standards/team-model.md → "The team is the data boundary").
 *
 * A project is in a team through `Project.teamId`, which every production
 * write path sets (a person's project, a new team's anchor, the bootstrap seed)
 * and the backfill gave every existing non-root project. The second arm reads a
 * row with no owner yet as in the team it anchors (`Team.projectId`); only test
 * fixtures still create those. Everything inside a project — its
 * channels, tickets, knowledge — is in that project's team, so every other
 * fragment here is this one behind a relation.
 *
 * `teamId` is the selected team: `tenant.teamId` on a request, the owning team
 * of the run's channel for an agent. Never a team id a request body named.
 */
export const projectInTeamWhere = (selected: TeamScope): Prisma.ProjectWhereInput => {
  // An absent team never reads as "no filter": an untyped caller handing in
  // `undefined` would otherwise turn the first arm into "every project".
  const { teamId, projectIds } = scopeOf(selected)
  // A guest's projects go inside each arm, so a caller's own `id` beside this fragment still applies.
  const only = projectIds ? { id: { in: [...projectIds] } } : {}
  return {
    OR: [
      { teamId, ...only },
      { teamId: null, teams: { some: { id: teamId } }, ...only },
    ],
  }
}

/**
 * What every fragment here takes: the selected team id, or a reach
 * (team-reach.ts). A guest's reach is the projects of one team, so each
 * fragment keeps only its project arm for them and the arms for things outside
 * any project (client rooms, projectless tickets, agents' own spaces,
 * approvals, batch jobs) match nothing.
 */
export type TeamScope = string | TeamReach

const scopeOf = (selected: TeamScope): { teamId: string; projectIds: readonly string[] | null } => {
  if (typeof selected === 'string') return { teamId: selected || NO_SELECTED_TEAM_ID, projectIds: null }
  const teamId = selected?.teamId || NO_SELECTED_TEAM_ID
  return selected?.kind === 'projects' ? { teamId, projectIds: selected.projectIds } : { teamId, projectIds: null }
}

/** The team a non-project arm may match: none for a guest. */
const wholeTeamOf = (selected: TeamScope): string => {
  const { teamId, projectIds } = scopeOf(selected)
  return projectIds ? NO_SELECTED_TEAM_ID : teamId
}

/**
 * A scope as the two things a reader that takes one asks separately: the
 * selected team for whatever is not filed under a project (none for a guest),
 * and the guest's reach, which only project-filed things match.
 */
export const splitTeamScope = (selected: TeamScope): { teamId: string; reach: GuestReach | null } => ({
  teamId: wholeTeamOf(selected),
  reach: typeof selected !== 'string' && selected?.kind === 'projects' ? selected : null,
})

/**
 * Ordinary rooms are in their project's team. Clients activity rooms have
 * no project; their explicit team owns them. The nested conjunction lets a
 * caller add its own audience OR without replacing this team boundary.
 */
export const channelInTeamWhere = (teamId: TeamScope): Prisma.ChannelWhereInput => ({
  AND: [{ OR: [
    { project: { is: projectInTeamWhere(teamId) } },
    { systemChannelType: 'client_channel', projectId: null, teamId: wholeTeamOf(teamId) },
  ] }],
})

/** Batch-job creation captures the selected team in its immutable launch origin. */
export const taskSetInTeamWhere = (teamId: TeamScope): Prisma.TaskSetWhereInput => ({
  AND: [{ OR: [
    { launchOrigin: { path: ['tenant', 'teamId'], equals: wholeTeamOf(teamId) } },
    { legacyTeamId: wholeTeamOf(teamId) },
  ] }],
})

/**
 * A workflow installation is in the team it was installed from; one with no
 * team recorded is in its channel's team. Another team's installation — and
 * the event triggers it owns — is missing (docs/standards/team-model.md).
 */
export const workflowInstallationInTeamWhere = (teamId: TeamScope): Prisma.WorkflowInstallationWhereInput => {
  const id = wholeTeamOf(teamId)
  return { OR: [{ teamId: id }, { teamId: null, channel: { is: channelInTeamWhere(id) } }] }
}

/**
 * An approval is in its channel's team. One raised outside a channel (a paired
 * credential's) is in the team it names, or in every team when it names none.
 * The approvals list and the alerts bell both read it.
 */
export const approvalInTeamWhere = (teamId: TeamScope): Prisma.ApprovalRequestWhereInput => {
  // Approvals belong to the team's members and agents; a guest has none of them.
  if (scopeOf(teamId).projectIds) return { id: { in: [] } }
  const id = wholeTeamOf(teamId)
  return {
    OR: [
      { channelId: null, OR: [{ teamId: null }, { teamId: id }] },
      { channel: channelInTeamWhere(id) },
    ],
  }
}

/**
 * A ticket is in its project's team. A projectless ticket has no project to
 * follow, so it is in the team its creator had selected (`Task.teamId`), or
 * the team of the run that made it.
 */
export const taskInTeamWhere = (teamId: TeamScope): Prisma.TaskWhereInput => ({
  OR: [
    { project: { is: projectInTeamWhere(teamId) } },
    { projectId: null, teamId: wholeTeamOf(teamId) },
    { projectId: null,
      run: { is: { thread: { is: { channel: { is: channelInTeamWhere(wholeTeamOf(teamId)) } } } } } },
  ],
})

/**
 * An ordinary agent is in the team it records. `Agent.teamId` is written from
 * the selected team when the agent is made, and migration
 * `20261002100000_agent_team_backfill` gave every older one its team. System
 * agents (the Personal Assistant, global agents) are organisation rows and are
 * not matched here; their homes are per team, in each team's channel root.
 */
export const agentInTeamWhere = (teamId: TeamScope): Prisma.AgentWhereInput => ({
  teamId: wholeTeamOf(teamId),
})

/**
 * The projects whose content is the team's: every project in it except its
 * channel root, which holds rooms and homes but no documents.
 */
export const teamContentProjectWhere = (teamId: TeamScope): Prisma.ProjectWhereInput => ({
  channelRoot: false,
  ...projectInTeamWhere(teamId),
})

/**
 * A knowledge space is in its project's team. An agent's documents home is in
 * its agent's team instead: its project is only a storage envelope, and an
 * older agent's home is filed under a channel root.
 */
export const knowledgeSpaceInTeamWhere = (teamId: TeamScope): Prisma.KnowledgeSpaceWhereInput => ({
  OR: [
    { ownerAgentId: { not: null }, ownerAgent: { is: agentInTeamWhere(teamId) } },
    { ownerAgentId: null, project: { is: teamContentProjectWhere(teamId) } },
  ],
})

/**
 * The selected team of a caller that has none — an agent credential paired
 * without a team, a context built before the session carried one. It is a
 * well-formed id no team ever has, so every fragment above built from it
 * matches nothing: a missing team fails closed instead of meaning "every team".
 */
export const NO_SELECTED_TEAM_ID = '00000000-0000-0000-0000-000000000000'

/** `tenant.teamId`, or the id that matches no team when a context has none. */
export const selectedTeamIdOf = (tenant: { teamId?: string | null } | undefined): string =>
  tenant?.teamId ?? NO_SELECTED_TEAM_ID

/** Whether a selected team is a real one: present, and not the no-team id. */
export const isSelectedTeam = (teamId: string | null | undefined): teamId is string =>
  Boolean(teamId) && teamId !== NO_SELECTED_TEAM_ID

const realTeamWhere = (organizationId: string): Prisma.TeamWhereInput => ({
  systemManaged: false,
  OR: [{ project: { organizationId } }, { projects: { some: { organizationId } } }],
})

/**
 * The team a project is in: `Project.teamId`, or for a row the backfill has not
 * reached, the ordinary team it anchors. For the background questions asked
 * after a request has gone — a watcher's notification, a ticket trigger's
 * editor check — where the project itself is the subject and its own team is
 * the boundary. A team's channel root carries its team like any project.
 */
export const projectOwningTeamId = async (
  prisma: Pick<PrismaClient, 'project'> | Prisma.TransactionClient,
  projectId: string,
): Promise<string | null> => {
  const project = await prisma.project.findUnique({
    where: { id: projectId },
    select: {
      teamId: true,
      teams: {
        where: { systemManaged: false },
        select: { id: true },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        take: 1,
      },
    },
  })
  return project?.teamId ?? project?.teams[0]?.id ?? null
}

/**
 * The team a room is in, from a channel already loaded with its project's
 * `teamId`: the project's team (as `channelInTeamWhere` reads it), else the team
 * the channel hangs from — a project that names no team is the older shape
 * whose one team hangs from it. Never `Channel.teamId` alone: for a home DM that
 * is a hidden system team.
 */
export const channelRoomTeamId = (channel: {
  project: { teamId: string | null } | null
  teamId: string
}): string => channel.project?.teamId ?? channel.teamId

/**
 * The team a channel's work is in: its project's (`projectOwningTeamId`),
 * never `Channel.teamId`, which is a hidden system team for a home DM. A
 * shared room, direct message or system home is in its team's channel root,
 * so it answers like any other room. Null for a missing channel, which every
 * predicate reads as "nothing".
 */
export const resolveChannelOwningTeamId = async (
  prisma: Pick<PrismaClient, 'channel' | 'project'> | Prisma.TransactionClient,
  input: { channelId: string; organizationId: string },
): Promise<string | null> => {
  const channel = await prisma.channel.findFirst({
    where: { id: input.channelId, organizationId: input.organizationId },
    select: { projectId: true, teamId: true, systemChannelType: true },
  })
  if (!channel) return null
  return channel.systemChannelType === 'client_channel' && channel.projectId === null
    ? channel.teamId : channel.projectId ? projectOwningTeamId(prisma, channel.projectId) : null
}

/** SQL companion to `channelInTeamWhere` for a trusted room alias inside a raw query. */
export const channelInTeamSql = (channel: Prisma.Sql, teamId: string | null | undefined): Prisma.Sql => {
  const id = teamId || NO_SELECTED_TEAM_ID
  return Prisma.sql`EXISTS (
    SELECT 1 FROM projects cp
    WHERE cp.id = ${channel}.project_id
      AND (cp.team_id = ${id}::uuid OR (cp.team_id IS NULL AND EXISTS (
        SELECT 1 FROM teams tm WHERE tm.project_id = cp.id AND tm.id = ${id}::uuid
      )))
  )`
}

/** SQL companion to the owning-team resolver, for guards inside a protected write.
 * The channel is a trusted SQL alias, never a caller-provided identifier.
 */
export const channelOwningTeamIdSql = (channel: Prisma.Sql): Prisma.Sql => Prisma.sql`
  CASE WHEN ${channel}.system_channel_type = 'client_channel' AND ${channel}.project_id IS NULL
    THEN ${channel}.team_id
    ELSE (SELECT COALESCE(owning_project.team_id,
      (SELECT anchor.id FROM teams AS anchor WHERE anchor.project_id = owning_project.id
        AND anchor.system_managed = false ORDER BY anchor.created_at, anchor.id LIMIT 1))
      FROM projects AS owning_project WHERE owning_project.id = ${channel}.project_id)
  END
`

/**
 * The team a knowledge space is in, by the rule `knowledgeSpaceInTeamWhere`
 * applies: its owner agent's team, else its project's. Null for a space in a
 * channel root, which holds no team's documents.
 */
export const resolveKnowledgeSpaceTeamId = async (
  prisma: Pick<PrismaClient, 'knowledgeSpace' | 'project'> | Prisma.TransactionClient,
  input: { organizationId: string; spaceId: string },
): Promise<string | null> => {
  const space = await prisma.knowledgeSpace.findFirst({
    where: { id: input.spaceId, organizationId: input.organizationId },
    select: {
      ownerAgent: { select: { teamId: true } },
      project: { select: { channelRoot: true } },
      projectId: true,
    },
  })
  if (!space) return null
  if (space.ownerAgent) return space.ownerAgent.teamId
  if (space.project.channelRoot) return null
  return projectOwningTeamId(prisma, space.projectId)
}

/**
 * The organisation's home team: its oldest SSO-bound team, else its oldest
 * team. Where an ordinary agent made with no selected team is placed, the same
 * rule the agent backfill applied.
 */
export const resolveOrganizationHomeTeamId = async (
  prisma: Pick<PrismaClient, 'team'> | Prisma.TransactionClient,
  organizationId: string,
): Promise<string | null> => {
  const [bound, oldest] = await Promise.all([
    prisma.team.findFirst({
      where: { ...realTeamWhere(organizationId), externalTeamId: { not: null } },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: { id: true },
    }),
    prisma.team.findFirst({
      where: realTeamWhere(organizationId),
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: { id: true },
    }),
  ])
  return bound?.id ?? oldest?.id ?? null
}

/**
 * The realtime audience of one team's content that has no channel of its own
 * — an agent, a team's accounts or tools (docs/standards/team-model.md). A
 * connection holds only its own session's team scope, so another team never
 * hears it. A row with no team (a built-in agent every team shares) reaches
 * the organisation scope, whose events carry ids only and say "refetch".
 */
export const teamOrOrganizationScope = (input: {
  organizationId: string
  teamId: string | null | undefined
}): WsScope => input.teamId
  ? { kind: 'team', organizationId: parseOrganizationId(input.organizationId), teamId: parseTeamId(input.teamId) }
  : { kind: 'organization', organizationId: parseOrganizationId(input.organizationId) }

/**
 * Where an `agent.updated` for one agent goes: its team (or the organisation
 * for a built-in agent with none) and the agent's own scope.
 */
export const agentRealtimeScopes = async (
  prisma: Pick<PrismaClient, 'agent'> | Prisma.TransactionClient,
  input: { agentId: string; organizationId: string },
): Promise<WsScope[]> => {
  const agent = await prisma.agent.findFirst({
    where: { id: input.agentId, organizationId: input.organizationId },
    select: { teamId: true },
  })
  return [
    teamOrOrganizationScope({ organizationId: input.organizationId, teamId: agent?.teamId }),
    { kind: 'agent', agentId: parseAgentId(input.agentId) },
  ]
}
