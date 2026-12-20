import { readUoaGuestStanding, readUoaOrgMe, type UoaGuestStanding } from '@nessie/runtime'
import { splitUoaTeamsByRole, type UoaSessionIdentity } from '@nessie/schemas'

import {
  toRosterError,
  type UoaRosterDeps,
  UoaRosterRejectedError,
} from './uoa-org-request.js'
import { delegatedSettings, requireOrgSessionIdentity } from './uoa-org-roster.js'

/** UOA's non-configurable recovery role; it holds every declared capability. */
export const UOA_OWNER_ROLE = 'owner'

export type UoaRoleGrantScope = 'org' | 'team'

/** The verified product config's role-to-capability declaration. */
export type UoaRoleGrants = Partial<Record<UoaRoleGrantScope, Record<string, readonly string[]>>>

export type UoaOrganizationRoleContext = {
  organizationId: string
  role: string
  teamRoles: Record<string, string>
  teamIds?: string[]
  /**
   * Display names of this organisation's teams, by UOA team id, from the same
   * answer's `team_directory`. Labels only: which teams the caller holds is
   * `teamIds`, never this map, and a team missing here is read on its own.
   */
  teamNames: Record<string, string>
  /**
   * Set when UOA calls the caller a guest of the team their own session names
   * (docs/standards/project-guests.md). That team is in neither list above.
   */
  guest?: UoaGuestStanding
}

const asRecord = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null

const text = (value: unknown): string | undefined =>
  typeof value === 'string' && value.trim().length > 0 ? value.trim() : undefined

/**
 * Resolve one declared capability from one live UOA role. This is deliberately
 * generic: the product owns the capability name and signed grant table, while
 * UOA remains the authority for the role string. Unknown roles hold nothing.
 */
export const uoaRoleHoldsCapability = (
  grants: UoaRoleGrants,
  scope: UoaRoleGrantScope,
  role: string | null | undefined,
  capability: string,
): boolean =>
  role === UOA_OWNER_ROLE || grants[scope]?.[role ?? '']?.includes(capability) === true

/** Platform authority comes only from UOA's live ADMIN-domain role check. */
export const readUoaSystemAdminCapability = async (
  organizationId: string,
  identity: UoaSessionIdentity | undefined,
  deps: Omit<UoaRosterDeps, 'subjectAssertion'> = {},
): Promise<boolean> => {
  const assertionIdentity = requireOrgSessionIdentity(organizationId, identity)
  try {
    const payload = await readUoaOrgMe(delegatedSettings(deps.assuranceResolver), assertionIdentity, {
      fetchImpl: deps.fetchImpl,
      resolveHost: deps.resolveHost,
    })
    // Missing, malformed and historical payloads never become authority.
    const body = asRecord(payload)
    return asRecord(body?.org)?.org_id === organizationId && body?.system_admin === true
  } catch (error) {
    throw toRosterError(error)
  }
}

/**
 * Read the caller's current ORGANISATION role from UOA through the subject
 * assertion path. The response must name precisely the organisation the
 * caller asked Nessie to administer; anything else is a refusal, not a
 * fallback to a local membership projection. Concurrent reads for the same
 * session share the one in flight (`readUoaOrgMe`); nothing outlives it.
 */
export const readUoaOrganizationRoleContext = async (
  organizationId: string,
  identity: UoaSessionIdentity | undefined,
  deps: Omit<UoaRosterDeps, 'subjectAssertion'> = {},
): Promise<UoaOrganizationRoleContext> => {
  const assertionIdentity = requireOrgSessionIdentity(organizationId, identity)
  let payload: unknown
  try {
    payload = await readUoaOrgMe(delegatedSettings(deps.assuranceResolver), assertionIdentity, {
      fetchImpl: deps.fetchImpl,
      resolveHost: deps.resolveHost,
    }, deps.uoaReadScope)
  } catch (error) {
    throw toRosterError(error)
  }
  const org = asRecord(asRecord(payload)?.org)
  const resolvedOrganizationId = text(org?.org_id)
  const role = text(org?.org_role)
  if (resolvedOrganizationId !== organizationId || !role) {
    throw new UoaRosterRejectedError(
      '[uoa] the current user has no active role in this organisation',
      403,
      'INSUFFICIENT_ORG_ROLE',
    )
  }
  const rawTeamRoles = asRecord(org?.team_roles)
  const teamRoles = Object.fromEntries(
    Object.entries(rawTeamRoles ?? {}).flatMap(([teamId, value]) => {
      const role = text(value)
      return role ? [[teamId, role]] : []
    }),
  )
  // `team_directory` spans every organisation the person is in; only this
  // organisation's rows name its teams.
  const directory = org?.team_directory
  const teamNames = Object.fromEntries((Array.isArray(directory) ? directory : []).flatMap((value) => {
    const entry = asRecord(value)
    const teamId = text(entry?.teamId)
    const name = text(entry?.name)
    return teamId && name && text(entry?.orgId) === resolvedOrganizationId ? [[teamId, name]] : []
  }))
  const teams = org?.teams
  const listed = Array.isArray(teams) && teams.every((team) => typeof team === 'string')
  // A team is the caller's only when the role in that exact team makes them a
  // member. A guest's teams, and teams with no role, are never listed here:
  // whether the session's own team is one they are a guest of is said apart.
  const { memberTeamIds, memberTeamRoles } = splitUoaTeamsByRole(
    listed ? teams as string[] : Object.keys(teamRoles), teamRoles)
  const guest = readUoaGuestStanding(payload, organizationId, assertionIdentity.teamId)
  return { organizationId: resolvedOrganizationId, role, teamRoles: memberTeamRoles, teamNames,
    ...(listed ? { teamIds: memberTeamIds } : {}),
    ...(guest ? { guest: guest.standing } : {}),
  }
}
