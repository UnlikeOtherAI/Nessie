import { isFullUoaRole, isUoaGuestRole } from '@nessie/schemas'

/**
 * A guest standing in one exact team, as UnlikeOtherAI reported it
 * (docs/standards/project-guests.md).
 */
export type UoaGuestStanding = {
  /** Changes whenever the standing is made again: the accepted invitation's id. */
  standingId: string
  /** The reference Nessie gave the invitation, or null when it came from elsewhere. */
  clientReference: string | null
}

const record = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null

const text = (value: unknown): string | null =>
  typeof value === 'string' && value.trim() ? value.trim() : null

/**
 * Reads the guest standing UOA's `/org/me` answer states for one exact team,
 * or null. Every fact must agree: the organisation, the team listed with the
 * role `guest` in that team, and its directory entry naming the accepted
 * invitation. An organisation owner or admin is never a guest, so UOA reports
 * their organisation role there instead.
 */
export const readUoaGuestStanding = (
  payload: unknown,
  externalOrgId: string,
  externalTeamId: string,
): { organizationRole: string; standing: UoaGuestStanding } | null => {
  const org = record(record(payload)?.org)
  if (!org || text(org.org_id) !== externalOrgId) return null
  const organizationRole = text(org.org_role)
  if (!organizationRole || !(isFullUoaRole(organizationRole) || isUoaGuestRole(organizationRole))) return null
  const teams = Array.isArray(org.teams) ? org.teams : []
  if (!teams.some((team) => text(team) === externalTeamId)) return null
  const teamRoles = record(org.team_roles)
  if (!teamRoles || !Object.hasOwn(teamRoles, externalTeamId) || !isUoaGuestRole(teamRoles[externalTeamId])) {
    return null
  }
  const directory = Array.isArray(org.team_directory) ? org.team_directory : []
  const entry = directory.map(record).find((item) => text(item?.teamId) === externalTeamId)
  if (!entry || !isUoaGuestRole(entry.role)) return null
  const entryOrg = text(entry.orgId)
  if (entryOrg && entryOrg !== externalOrgId) return null
  const invitation = record(entry.guestInvitation)
  const standingId = text(invitation?.inviteId)
  if (!standingId) return null
  return {
    organizationRole: organizationRole.toLowerCase(),
    standing: { standingId, clientReference: text(invitation?.clientReference) },
  }
}
