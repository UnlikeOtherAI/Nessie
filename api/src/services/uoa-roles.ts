import type { MemberRole } from '@prisma/client'
import { isUoaGuestRole } from '@nessie/schemas'

import type { ExternalAuthTeam } from './identity-display.js'

/** UOA roles are verified input, never persisted membership authority. Missing or
 * unrecognized org/team roles refuse admission before principal materialization.
 * Product project/channel grants remain independently owned by Nessie.
 */

/**
 * UOA claimed a role string this deployment cannot resolve to a local standing.
 * Thrown before any membership write, and answered as a refusal at each auth
 * boundary (`auth-login`, `auth-refresh`, `uoa-team-switch`).
 */
export class UoaUnrecognizedRoleError extends Error {
  constructor(
    readonly scope: 'org' | 'team',
    readonly claimedRole: string,
  ) {
    super(
      `UnlikeOtherAI claimed the ${scope} role "${claimedRole}", which this Nessie `
      + 'deployment does not model. Nessie refuses the session rather than guess a standing.',
    )
    this.name = 'UoaUnrecognizedRoleError'
  }
}

/**
 * UOA roles (`owner | admin | member`, plus the legacy spelling `lead`) → Nessie
 * MemberRole. `null` means "not a role this deployment models" — never a
 * fallback tier. `lead` stays mapped: it is a known legacy spelling, not an
 * unknown.
 */
export const mapUoaMemberRole = (role: string | undefined): MemberRole | null => {
  switch ((role ?? '').trim().toLowerCase()) {
    case 'owner':
      return 'owner'
    case 'admin':
    case 'lead':
      return 'admin'
    case 'member':
      return 'member'
    default:
      return null
  }
}

export type UoaRoleClaims = {
  /** UOA's `org.org_role`, mapped; null when the token carried none. */
  orgRole: MemberRole | null
  /** UOA's `org.team_roles[externalTeamId]`, mapped; null when it carried none. */
  teamRole: MemberRole | null
}

export const NO_UOA_ROLE_CLAIMS: UoaRoleClaims = { orgRole: null, teamRole: null }

const claimedRole = (
  value: string | undefined,
  scope: 'org' | 'team',
): MemberRole | null => {
  const claimed = value?.trim() ?? ''
  if (claimed.length === 0) {
    return null
  }
  const mapped = mapUoaMemberRole(claimed)
  if (mapped === null) {
    throw new UoaUnrecognizedRoleError(scope, claimed)
  }
  return mapped
}

/**
 * Read the verified role claims for one team out of the token's `org`
 * claim. Throws `UoaUnrecognizedRoleError` when UOA claimed a role string this
 * deployment does not model; a *missing* claim is still simply `null`.
 */
export const resolveUoaRoleClaims = (
  team: ExternalAuthTeam | undefined,
  externalTeamId: string | undefined,
): UoaRoleClaims => ({
  orgRole: claimedRole(team?.orgRole, 'org'),
  teamRole: externalTeamId ? claimedRole(team?.teamRoles?.[externalTeamId], 'team') : null,
})

/** Missing role evidence cannot make the first materializer an administrator. */
export const requireUoaRoleClaims = (claims: UoaRoleClaims): { orgRole: MemberRole; teamRole: MemberRole } => {
  if (!claims.orgRole) throw new UoaUnrecognizedRoleError('org', '(missing)')
  if (!claims.teamRole) throw new UoaUnrecognizedRoleError('team', '(missing)')
  return { orgRole: claims.orgRole, teamRole: claims.teamRole }
}

/**
 * True when the verified token names this person a guest of the exact team
 * they are entering (docs/standards/project-guests.md). Only the role in that
 * team counts: someone who is a member of another team is still a guest here.
 */
export const isUoaGuestTeamClaim = (
  team: ExternalAuthTeam | undefined,
  externalTeamId: string | undefined,
): boolean =>
  Boolean(externalTeamId) && Object.hasOwn(team?.teamRoles ?? {}, externalTeamId!)
  && isUoaGuestRole(team!.teamRoles[externalTeamId!])

/** The role a session of this exact team carries: a guest of it works as an ordinary member. */
export const requireUoaSessionRole = (
  team: ExternalAuthTeam | undefined,
  externalTeamId: string | undefined,
): MemberRole => isUoaGuestTeamClaim(team, externalTeamId)
  ? 'member' : requireUoaRoleClaims(resolveUoaRoleClaims(team, externalTeamId)).orgRole

/**
 * What UOA asserted about this person's teams, keyed by external organisation
 * id. Built from the verified rotation directory (`/org/me`, which spans every
 * organisation the person can switch into) and, for the organisation the
 * session is standing in, unioned with the `org.teams` claim carried by the
 * signed access token itself.
 */
export type UoaAssertedTeams = ReadonlyMap<string, ReadonlySet<string>>

export const buildUoaAssertedTeams = (input: {
  activeExternalOrgId?: string
  claimedTeamIds?: readonly string[]
  entries: readonly { organizationId: string; teamId: string }[]
}): UoaAssertedTeams => {
  const asserted = new Map<string, Set<string>>()
  const add = (organizationId: string, teamId: string): void => {
    const teams = asserted.get(organizationId)
    if (teams) {
      teams.add(teamId)
      return
    }
    asserted.set(organizationId, new Set([teamId]))
  }
  for (const entry of input.entries) {
    add(entry.organizationId, entry.teamId)
  }
  if (input.activeExternalOrgId) {
    for (const teamId of input.claimedTeamIds ?? []) {
      add(input.activeExternalOrgId, teamId)
    }
  }
  return asserted
}
