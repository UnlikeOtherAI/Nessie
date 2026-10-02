import type { Prisma, PrismaClient } from '@prisma/client'

/**
 * The team boundary, as the one Prisma fragment every access predicate
 * composes (docs/standards/team-model.md → "The team is the data boundary").
 *
 * A project is in a team through `Project.teamId`. The second arm reads a row
 * the ownership backfill left unassigned: it is in the team it anchors
 * (`Team.projectId`), exactly as before. Everything inside a project — its
 * channels, tickets, knowledge — is in that project's team, so every other
 * fragment here is this one behind a relation.
 *
 * `teamId` is the selected team: `tenant.teamId` on a request, the owning team
 * of the run's channel for an agent. Never a team id a request body named.
 */
export const projectInTeamWhere = (teamId: string): Prisma.ProjectWhereInput => ({
  OR: [
    { teamId },
    { teamId: null, teams: { some: { id: teamId } } },
    // The organisation's one shared channel root (standalone rooms, direct
    // messages, system homes) has no team yet. It stays reachable from every
    // team until the root is per team; that change deletes this arm.
    { teamId: null, channelRoot: true },
  ],
})

/** A channel is in its project's team — system homes and shared rooms included. */
export const channelInTeamWhere = (teamId: string): Prisma.ChannelWhereInput => ({
  project: { is: projectInTeamWhere(teamId) },
})

/**
 * An ordinary agent is in the team it records. `Agent.teamId` is written from
 * the selected team when the agent is made, and migration
 * `20261002090000_agent_team_backfill` gave every older one its team. System
 * agents (the Personal Assistant, global agents) are organisation rows and are
 * not matched here; their per-team homes are a later change.
 */
export const agentInTeamWhere = (teamId: string): Prisma.AgentWhereInput => ({ teamId })

/**
 * The projects whose content is the team's: every project in it except the
 * shared channel root, which holds rooms and homes but no team's documents.
 */
export const teamContentProjectWhere = (teamId: string): Prisma.ProjectWhereInput => ({
  channelRoot: false,
  ...projectInTeamWhere(teamId),
})

/**
 * A knowledge space is in its project's team. An agent's documents home is in
 * its agent's team instead: its project is only a storage envelope, and an
 * older agent's home is filed under the shared channel root.
 */
export const knowledgeSpaceInTeamWhere = (teamId: string): Prisma.KnowledgeSpaceWhereInput => ({
  OR: [
    { ownerAgentId: { not: null }, ownerAgent: { is: agentInTeamWhere(teamId) } },
    { ownerAgentId: null, project: { is: teamContentProjectWhere(teamId) } },
  ],
})

/** Matches nothing: the answer for a viewer that has no selected team. */
export const NO_TEAM_WHERE = { id: { in: [] as string[] } }

const realTeamWhere = (organizationId: string): Prisma.TeamWhereInput => ({
  systemManaged: false,
  OR: [{ project: { organizationId } }, { projects: { some: { organizationId } } }],
})

/** What deciding a channel's owning team needs from its project. */
export const OWNING_PROJECT_SELECT = {
  channelRoot: true,
  teamId: true,
  teams: {
    where: { systemManaged: false },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: { id: true },
    take: 1,
  },
} satisfies Prisma.ProjectSelect

export type OwningProjectFacts = Prisma.ProjectGetPayload<{ select: typeof OWNING_PROJECT_SELECT }>

/**
 * The team an agent works in for one run: the owning team of the run's
 * channel — its project's `Project.teamId`, or the team that project anchors.
 * Never `Channel.teamId`, which is a hidden system team for a system home.
 *
 * The shared channel root (direct messages, system homes) has no team yet, so
 * a run there works in the team it was started from (`tenant.teamId`), and
 * only when that is a real team of the organisation. Null otherwise, which
 * every predicate reads as "nothing".
 */
export const owningTeamIdOfProject = async (
  prisma: Pick<PrismaClient, 'team'> | Prisma.TransactionClient,
  project: OwningProjectFacts | null | undefined,
  input: { organizationId: string; startedFromTeamId?: string | null | undefined },
): Promise<string | null> => {
  if (!project) return null
  if (project.teamId) return project.teamId
  if (project.teams[0]) return project.teams[0].id
  if (!project.channelRoot || !input.startedFromTeamId) return null
  const team = await prisma.team.findFirst({
    where: { id: input.startedFromTeamId, ...realTeamWhere(input.organizationId) },
    select: { id: true },
  })
  return team?.id ?? null
}

/** `owningTeamIdOfProject` for a channel id. */
export const resolveChannelOwningTeamId = async (
  prisma: Pick<PrismaClient, 'channel' | 'team'> | Prisma.TransactionClient,
  input: { channelId: string; organizationId: string; startedFromTeamId?: string | null },
): Promise<string | null> => {
  const channel = await prisma.channel.findFirst({
    where: { id: input.channelId, organizationId: input.organizationId },
    select: { project: { select: OWNING_PROJECT_SELECT } },
  })
  return owningTeamIdOfProject(prisma, channel?.project, input)
}

/**
 * The team a knowledge space is in, by the rule `knowledgeSpaceInTeamWhere`
 * applies: its owner agent's team, else its project's. Null for a space in the
 * shared channel root, which is in no team.
 */
export const resolveKnowledgeSpaceTeamId = async (
  prisma: Pick<PrismaClient, 'knowledgeSpace'> | Prisma.TransactionClient,
  input: { organizationId: string; spaceId: string },
): Promise<string | null> => {
  const space = await prisma.knowledgeSpace.findFirst({
    where: { id: input.spaceId, organizationId: input.organizationId },
    select: {
      ownerAgent: { select: { teamId: true } },
      project: {
        select: {
          channelRoot: true,
          teamId: true,
          teams: {
            where: { systemManaged: false },
            orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
            select: { id: true },
            take: 1,
          },
        },
      },
    },
  })
  if (!space) return null
  if (space.ownerAgent) return space.ownerAgent.teamId
  if (space.project.channelRoot) return null
  return space.project.teamId ?? space.project.teams[0]?.id ?? null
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
