import { NO_SELECTED_TEAM_ID, selectedTeamIdOf } from './team-scope.js'

/**
 * What a request may read inside the organisation
 * (docs/plans/2026-12-17-project-guests). A member reaches their selected team;
 * a guest reaches only the projects of one team they were set up for.
 */
export type TeamReach =
  | { kind: 'team'; teamId: string }
  | { kind: 'projects'; teamId: string; projectIds: readonly string[] }

export type GuestReach = Extract<TeamReach, { kind: 'projects' }>

/**
 * A guest's reach is attached to the exact tenant object their admission
 * built, never stored on it. A guest's tenant names no team
 * (`NO_SELECTED_TEAM_ID`), so code that copies the tenant, serialises it for a
 * worker job or ignores reach altogether finds nothing instead of the team.
 */
const guestReaches = new WeakMap<object, GuestReach>()

export const attachGuestReach = (tenant: object, reach: { teamId: string; projectIds: readonly string[] }): void => {
  if (!reach.teamId || reach.teamId === NO_SELECTED_TEAM_ID) throw new Error('GUEST_REACH_TEAM_REQUIRED')
  guestReaches.set(tenant, Object.freeze({
    kind: 'projects',
    teamId: reach.teamId,
    projectIds: Object.freeze([...new Set(reach.projectIds)]),
  }))
}

/** The guest reach admission attached to this tenant, or null for everyone else. */
export const guestReachOf = (tenant: object | null | undefined): GuestReach | null =>
  tenant ? guestReaches.get(tenant) ?? null : null

/** The reach to filter by: a guest's projects, otherwise the selected team. */
export const reachOf = (tenant: { teamId?: string | null } | undefined): TeamReach =>
  guestReachOf(tenant) ?? { kind: 'team', teamId: selectedTeamIdOf(tenant) }

/** The team a reach is inside, for checks that read the team's own settings. */
export const reachTeamId = (reach: TeamReach): string => reach.teamId

/** True when the project is inside the reach of a guest; members are not asked here. */
export const guestReachIncludesProject = (reach: GuestReach, projectId: string | null | undefined): boolean =>
  Boolean(projectId) && reach.projectIds.includes(projectId!)
