import type { MeResponse } from '@nessie/schemas'

import { teamsFromMe, type Team, type TeamDirectorySource } from '../../lib/teams'

import { familyViewer } from '../../navigation/family-sections'

/**
 * Whether the Me page offers this person their own email and calendar.
 *
 * SUPERVISED-MEMBER CHECK: children connect nothing. Today every team admin
 * and ordinary member sees the block; this is the one place that hides it from
 * a supervised member, through `familyViewer(me).supervised`, which reads
 * `false` until the supervised-member capability sets it.
 */
export const showsOwnConnections = (me: Pick<MeResponse, 'user'> | null | undefined): boolean =>
  !familyViewer(me).supervised

/**
 * The families this session lists: every team it names is the session's
 * app's (docs/standards/team-hosts.md, "Two apps, one sign-in"), so these are
 * the person's families; a deployment without two apps may name work teams
 * too, which are left out.
 */
export const familiesOf = (me: TeamDirectorySource | null | undefined): Team[] => {
  if (!me) return []
  const family = new Set([
    ...(me.uoaTeams ?? []).filter((team) => team.interface === 'family').map((team) => team.teamId),
    ...(me.memberships ?? []).flatMap((membership) => membership.projects.flatMap((project) =>
      project.teams.filter((team) => team.interface === 'family').map((team) => team.teamId))),
  ])
  return teamsFromMe(me).filter((team) => family.has(team.teamId))
}
