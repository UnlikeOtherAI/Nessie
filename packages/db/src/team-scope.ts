import type { Prisma } from '@prisma/client'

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
export const projectInTeamWhere = (selectedTeamId: string): Prisma.ProjectWhereInput => {
  // An absent team never reads as "no filter": an untyped caller handing in
  // `undefined` would otherwise turn the first arm into "every project".
  const teamId = selectedTeamId || NO_SELECTED_TEAM_ID
  return {
    OR: [
      { teamId },
      { teamId: null, teams: { some: { id: teamId } } },
      // The organisation's one shared channel root (standalone rooms, direct
      // messages, system homes) has no team yet. It stays reachable from every
      // team until the root is per team; that change deletes this arm.
      { teamId: null, channelRoot: true },
    ],
  }
}

/** A channel is in its project's team — system homes and shared rooms included. */
export const channelInTeamWhere = (teamId: string): Prisma.ChannelWhereInput => ({
  project: { is: projectInTeamWhere(teamId) },
})

/**
 * A ticket is in its project's team. A projectless ticket has no project to
 * follow, so it is in the team its creator had selected (`Task.teamId`), or
 * the team of the run that made it.
 */
export const taskInTeamWhere = (teamId: string): Prisma.TaskWhereInput => ({
  OR: [
    { project: { is: projectInTeamWhere(teamId) } },
    { projectId: null, teamId: teamId || NO_SELECTED_TEAM_ID },
    { projectId: null, run: { is: { thread: { is: { channel: { is: channelInTeamWhere(teamId) } } } } } },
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
