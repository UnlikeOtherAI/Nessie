import type { AccessContext } from '@nessie/executor-protocol/access-context'

/**
 * Organisation owners and admins have identical product management permissions.
 * Actual role identity remains distinct for UOA contracts and last-owner continuity.
 * See docs/standards/organization-administration.md.
 */
export const ORGANIZATION_ADMIN_ROLES: ReadonlySet<string> = new Set(['owner', 'admin'])

/** Owner or admin, from the role on a membership row. */
export const isAdminRole = (role: string | null | undefined): boolean =>
  role !== null && role !== undefined && ORGANIZATION_ADMIN_ROLES.has(role)

/**
 * Owner or admin among the roles an action context carries.
 *
 * Deliberately a second predicate rather than a collapse into `isAdminRole`:
 * where those roles come from is the caller's business — an API request
 * re-resolves them from the live `OrganizationMember` row, a worker-derived
 * context may carry a snapshot — and only the comparison is shared.
 */
export const isAdminActor = (actorContext: AccessContext): boolean =>
  (actorContext.actor.roles ?? []).some((role) => ORGANIZATION_ADMIN_ROLES.has(role))

/** Actual owner identity, for external role contracts; never a product management gate. */
export const isOwnerActor = (actorContext: AccessContext): boolean =>
  (actorContext.actor.roles ?? []).includes('owner')

/** Owner, and only owner, from the role on a membership row. */
export const isOwnerRole = (role: string | null | undefined): boolean =>
  role === 'owner'

/**
 * UOA roles that make someone a member of a team, with everything the team's
 * own rules give a member. `lead` is UOA's legacy spelling of admin.
 */
const FULL_UOA_ROLES: ReadonlySet<string> = new Set(['owner', 'admin', 'lead', 'member'])

/**
 * The UOA role of an outside person who belongs only to chosen projects of a
 * team (docs/plans/2026-12-17-project-guests). It never counts as membership of
 * the team or the organisation.
 */
export const UOA_GUEST_ROLE = 'guest'

const normalizedUoaRole = (role: unknown): string =>
  typeof role === 'string' ? role.trim().toLowerCase() : ''

/** True only for a role that makes someone a member of the team it was given in. */
export const isFullUoaRole = (role: unknown): role is string => FULL_UOA_ROLES.has(normalizedUoaRole(role))

/** True only for UOA's `guest` role. */
export const isUoaGuestRole = (role: unknown): role is string => normalizedUoaRole(role) === UOA_GUEST_ROLE

/**
 * Split UOA's team list by the role held in each exact team. A team counts as
 * membership only when its own role is a full role: an organisation role
 * earned in another team never opens it, and a team UOA listed without a role
 * gives nothing.
 */
export const splitUoaTeamsByRole = (
  teamIds: readonly string[],
  teamRoles: Readonly<Record<string, string>>,
): { memberTeamIds: string[]; memberTeamRoles: Record<string, string>; guestTeamIds: string[] } => {
  const memberTeamIds: string[] = []
  const memberTeamRoles: Record<string, string> = {}
  const guestTeamIds: string[] = []
  for (const teamId of new Set(teamIds)) {
    const role = Object.hasOwn(teamRoles, teamId) ? teamRoles[teamId] : undefined
    if (isFullUoaRole(role)) {
      memberTeamIds.push(teamId)
      memberTeamRoles[teamId] = role
    } else if (isUoaGuestRole(role)) {
      guestTeamIds.push(teamId)
    }
  }
  return { memberTeamIds, memberTeamRoles, guestTeamIds }
}
