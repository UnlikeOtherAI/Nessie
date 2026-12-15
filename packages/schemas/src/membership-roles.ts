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
