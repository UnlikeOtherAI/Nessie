import { Prisma, type PrismaClient } from '@prisma/client'
import { parseAgentId, parseOrganizationId, parseTeamId, type WsScope } from '@nessie/schemas'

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
 *
 * `viewer` is the person the read is for. A guest of the team
 * (docs/standards/project-guests.md) is an ordinary member whose team is only
 * the projects they are in, so each fragment takes the person and narrows
 * itself. Every caller says who that is; null means nobody in particular: the
 * team's own work, with no person whose reach could be narrower.
 */
export const projectInTeamWhere = (selectedTeamId: string, viewer: TeamViewer): Prisma.ProjectWhereInput => {
  // An absent team never reads as "no filter": an untyped caller handing in
  // `undefined` would otherwise turn the first arm into "every project".
  const teamId = selectedTeamId || NO_SELECTED_TEAM_ID
  if (!viewer) return { OR: [{ teamId }, { teamId: null, teams: { some: { id: teamId } } }] }
  const mine = { members: { some: { userId: viewer } } }
  return {
    OR: [
      { teamId, team: { is: notGuestWhere(viewer) } },
      { teamId, ...mine },
      { teamId: null, teams: { some: { id: teamId, ...notGuestWhere(viewer) } } },
      { teamId: null, teams: { some: { id: teamId } }, ...mine },
    ],
  }
}

/** The person a team read is for, or null for the team's own work. */
export type TeamViewer = string | null

/**
 * When a caller has already live-checked `guest_setups` for `(teamId, userId)`
 * in the same request and proved the person is NOT a guest (`isGuest === false`),
 * every `notGuestWhere(userId)` arm is unconditionally true, so the team-scope
 * predicates simplify to the non-guest (`null`) form with zero nested
 * `guest_setups` subqueries. Unknown (`undefined`) or `true` stays fail-closed
 * and evaluates the full guest predicate in SQL.
 */
export const teamScopeViewer = (
  userId: string | null | undefined,
  isGuest?: boolean,
): TeamViewer => (isGuest === false ? null : userId ?? null)

/**
 * The person an action context acts for: the signed-in user, or whoever an
 * agent is working for. Null for an agent working for nobody.
 */
export const teamViewerOf = (context: {
  actor: { actorType: string; actorId: string }
  actionContext?: { effectiveUserId?: string | null }
}): TeamViewer => context.actionContext?.effectiveUserId
  ?? (context.actor.actorType === 'user' ? context.actor.actorId : null)

/** A team this person is not a guest of: all of it is theirs to see, by the team's ordinary rules. */
export const notGuestWhere = (userId: string): Prisma.TeamWhereInput => ({ guestSetups: { none: { userId } } })

/**
 * Ordinary rooms are in their project's team. Clients activity rooms have
 * no project; their explicit team owns them. The nested conjunction lets a
 * caller add its own audience OR without replacing this team boundary.
 *
 * A guest has the rooms of their projects and their own direct messages, which
 * are filed under the team's channel root rather than in a project.
 */
export const channelInTeamWhere = (teamId: string, viewer: TeamViewer): Prisma.ChannelWhereInput => ({
  AND: [{ OR: [
    { project: { is: projectInTeamWhere(teamId, viewer) } },
    ...(viewer
      ? [{ type: 'dm' as const, members: { some: { userId: viewer } }, project: { is: projectInTeamWhere(teamId, null) } }]
      : []),
    { systemChannelType: 'client_channel', projectId: null, teamId: teamId || NO_SELECTED_TEAM_ID,
      ...(viewer ? { team: { is: notGuestWhere(viewer) } } : {}) },
  ] }],
})

/** Batch-job creation captures the selected team in its immutable launch origin. */
export const taskSetInTeamWhere = (teamId: string): Prisma.TaskSetWhereInput => ({
  AND: [{ OR: [
    { launchOrigin: { path: ['tenant', 'teamId'], equals: teamId || NO_SELECTED_TEAM_ID } },
    { legacyTeamId: teamId || NO_SELECTED_TEAM_ID },
  ] }],
})

/**
 * A workflow installation is in the team it was installed from; one with no
 * team recorded is in its channel's team. Another team's installation — and
 * the event triggers it owns — is missing (docs/standards/team-model.md).
 * Workflows are in the Admin section, which no guest has, so it takes no viewer.
 */
export const workflowInstallationInTeamWhere = (teamId: string): Prisma.WorkflowInstallationWhereInput => {
  const id = teamId || NO_SELECTED_TEAM_ID
  return { OR: [{ teamId: id }, { teamId: null, channel: { is: channelInTeamWhere(id, null) } }] }
}

/**
 * An approval is in its channel's team. One raised outside a channel (a paired
 * credential's) is in the team it names, or in every team when it names none.
 * The approvals list and the alerts bell both read it.
 */
export const approvalInTeamWhere = (teamId: string, viewer: TeamViewer): Prisma.ApprovalRequestWhereInput => ({
  OR: [
    { channelId: null, OR: [
      { teamId: null },
      { teamId: teamId || NO_SELECTED_TEAM_ID, ...(viewer ? { team: { is: notGuestWhere(viewer) } } : {}) },
    ] },
    { channel: channelInTeamWhere(teamId, viewer) },
  ],
})

/**
 * A ticket is in its project's team. A projectless ticket has no project to
 * follow, so it is in the team its creator had selected (`Task.teamId`), or
 * the team of the run that made it. A guest's own projectless tickets are theirs.
 */
export const taskInTeamWhere = (teamId: string, viewer: TeamViewer): Prisma.TaskWhereInput => ({
  OR: [
    { project: { is: projectInTeamWhere(teamId, viewer) } },
    { projectId: null, teamId: teamId || NO_SELECTED_TEAM_ID,
      ...(viewer ? { OR: [{ team: { is: notGuestWhere(viewer) } }, { ownerUserId: viewer },
        { assigneeUserId: viewer }, { createdByUserId: viewer }] } : {}) },
    { projectId: null, run: { is: { thread: { is: { channel: { is: channelInTeamWhere(teamId, viewer) } } } } } },
  ],
})

/**
 * An ordinary agent is in the team it records. `Agent.teamId` is written from
 * the selected team when the agent is made, and migration
 * `20261002100000_agent_team_backfill` gave every older one its team. System
 * agents (the Personal Assistant, global agents) are organisation rows and are
 * not matched here; their homes are per team, in each team's channel root.
 *
 * A guest works with the agents in their projects' rooms and the ones they talk
 * to directly. An agent row has no relation to its team, so whether the person
 * is a guest of it is asked through the team's projects.
 */
export const agentInTeamWhere = (selectedTeamId: string, viewer: TeamViewer): Prisma.AgentWhereInput => {
  const teamId = selectedTeamId || NO_SELECTED_TEAM_ID
  if (!viewer) return { teamId }
  return {
    teamId,
    AND: [{ OR: [
      { organization: { is: { projects: { none: {
        OR: [{ teamId, team: { is: { guestSetups: { some: { userId: viewer } } } } },
          { teams: { some: { id: teamId, guestSetups: { some: { userId: viewer } } } } }],
      } } } } },
      // Even an organisation administrator who is a guest here needs an accessible room.
      { bindings: { some: { channel: { is: {
        ...channelInTeamWhere(teamId, viewer),
        OR: [{ visibility: 'public' }, { members: { some: { userId: viewer } } }],
      } } } } },
    ] }],
  }
}

/**
 * The projects whose content is the team's: every project in it except its
 * channel root, which holds rooms and homes but no documents.
 */
export const teamContentProjectWhere = (teamId: string, viewer: TeamViewer): Prisma.ProjectWhereInput => ({
  channelRoot: false,
  ...projectInTeamWhere(teamId, viewer),
})

/**
 * A knowledge space is in its project's team. An agent's documents home is in
 * its agent's team instead: its project is only a storage envelope, and an
 * older agent's home is filed under a channel root.
 */
export const knowledgeSpaceInTeamWhere = (
  teamId: string, viewer: TeamViewer,
): Prisma.KnowledgeSpaceWhereInput => ({
  OR: [
    { ownerAgentId: { not: null }, ownerAgent: { is: agentInTeamWhere(teamId, viewer) } },
    { ownerAgentId: null, project: { is: teamContentProjectWhere(teamId, viewer) } },
    // Their My Docs space, wherever in the team it was filed.
    ...(viewer ? [{ ownerAgentId: null, userId: viewer, project: { is: teamContentProjectWhere(teamId, null) } }] : []),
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
export const channelInTeamSql = (
  channel: Prisma.Sql, teamId: string | null | undefined, viewer: TeamViewer,
): Prisma.Sql => {
  const id = teamId || NO_SELECTED_TEAM_ID
  const reach = viewer ? Prisma.sql`AND (
        NOT EXISTS (SELECT 1 FROM guest_setups gs WHERE gs.team_id = ${id}::uuid AND gs.user_id = ${viewer}::uuid)
        OR EXISTS (SELECT 1 FROM project_members gpm WHERE gpm.project_id = cp.id AND gpm.user_id = ${viewer}::uuid)
        OR (${channel}.type = 'dm' AND EXISTS (
          SELECT 1 FROM channel_members gcm WHERE gcm.channel_id = ${channel}.id AND gcm.user_id = ${viewer}::uuid))
      )` : Prisma.empty
  return Prisma.sql`EXISTS (
    SELECT 1 FROM projects cp
    WHERE cp.id = ${channel}.project_id
      AND (cp.team_id = ${id}::uuid OR (cp.team_id IS NULL AND EXISTS (
        SELECT 1 FROM teams tm WHERE tm.project_id = cp.id AND tm.id = ${id}::uuid
      )))
      ${reach}
  )`
}

/** Whether this person is a guest of the team: their reach in it is the projects they are in. */
export const isTeamGuest = async (
  prisma: Pick<PrismaClient, 'guestSetup'> | Prisma.TransactionClient,
  input: { teamId: string | null | undefined; userId: string | null | undefined },
): Promise<boolean> => Boolean(input.teamId && input.userId)
  && await prisma.guestSetup.count({ where: { teamId: input.teamId!, userId: input.userId! } }) > 0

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
