import type { Prisma } from '@prisma/client'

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
