import type { MeResponse } from '@nessie/schemas'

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
 * Whether the person also belongs to a work team, so the Me page offers the
 * existing team switch. Read from the session's own team directory.
 */
export const belongsToWorkTeam = (me: Pick<MeResponse, 'memberships' | 'uoaTeams'> | null | undefined): boolean =>
  Boolean(me?.uoaTeams?.some((team) => team.interface === 'work')
    || me?.memberships?.some((membership) => membership.projects.some((project) =>
      project.teams.some((team) => team.interface === 'work'))))
