import { isUoaGuestRole, type MemberRosterPermissions, type TeamInvitationRecord, type TeamMemberRecord, type PaginationMeta } from '@nessie/schemas'
import { UoaRosterUnavailableError } from './uoa-org-request.js'

const trimString = (value: unknown): string | undefined => {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed : undefined
}

export const asRecord = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null

/** Rows out of a `{ data: [...] }` / `{ members: [...] }` envelope, or nothing. */
const rowsAt = (payload: unknown, key: string): Record<string, unknown>[] => {
  const envelope = asRecord(payload)
  const rows = envelope ? envelope[key] : undefined
  if (!Array.isArray(rows)) return []
  return rows.flatMap((row) => {
    const record = asRecord(row)
    return record ? [record] : []
  })
}

const numberAt = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : undefined

export const parseUoaPaginationMeta = (payload: unknown): PaginationMeta => {
  const envelope = asRecord(payload)
  const meta = asRecord(envelope?.meta)
  return {
    hasMore: meta?.hasMore === true,
    nextCursor: trimString(meta?.nextCursor) ?? trimString(envelope?.next_cursor) ?? null,
    prevCursor: trimString(meta?.prevCursor) ?? null,
    ...(numberAt(envelope?.total) === undefined ? {} : { total: numberAt(envelope?.total) }),
  }
}

export const parseUoaRosterPermissions = (payload: unknown): MemberRosterPermissions => {
  const permissions = asRecord(asRecord(payload)?.permissions)
  return {
    addMember: permissions?.addMember === true,
    changeMemberRole: permissions?.changeMemberRole === true,
    removeMember: permissions?.removeMember === true,
    ...(typeof permissions?.deactivateMember === 'boolean'
      ? { deactivateMember: permissions.deactivateMember }
      : {}),
    ...(typeof permissions?.reactivateMember === 'boolean'
      ? { reactivateMember: permissions.reactivateMember }
      : {}),
    viewMemberEmail: permissions?.viewMemberEmail === true,
    ...(typeof permissions?.searchMemberCandidates === 'boolean'
      ? { searchMemberCandidates: permissions.searchMemberCandidates }
      : {}),
    ...(Array.isArray(permissions?.teamRoleOptions)
      ? {
          // A full member is never turned into a guest; remove and re-invite instead.
          // `isUoaGuestRole` narrows its own argument away from `string` when it
          // answers no, so the kept value is read from a separate reference.
          teamRoleOptions: permissions.teamRoleOptions.flatMap((role): string[] => {
            const value = trimString(role)
            return value && !isUoaGuestRole(role) ? [value] : []
          }),
        }
      : {}),
    ...(Array.isArray(permissions?.orgRoleOptions)
      ? {
          orgRoleOptions: permissions.orgRoleOptions.flatMap((role): string[] => {
            const value = trimString(role)
            return value && value !== 'owner' && !isUoaGuestRole(role) ? [value] : []
          }),
        }
      : {}),
  }
}

const optional = (
  entries: [string, string | undefined][],
): Record<string, string> =>
  Object.fromEntries(entries.filter((entry): entry is [string, string] => entry[1] !== undefined))

/**
 * Exported for `uoa-org-members.ts`: the organisation-wide roster (every org
 * member, no team join) reuses this same parser against the same
 * `/org/organisations/:orgId/members` payload this file already fetches for
 * team-roster identity — one parser, two callers, never a second copy.
 */
export const parseOrgMembers = (payload: unknown): Map<string, TeamMemberRecord> => {
  const members = new Map<string, TeamMemberRecord>()
  for (const row of rowsAt(payload, 'data')) {
    const identity = asRecord(row.identity)
    const uoaSub = trimString(row.subject) ?? trimString(row.userId)
    if (!uoaSub) continue
    const orgRole = Object.hasOwn(row, 'orgRole') ? row.orgRole : row.role
    members.set(uoaSub, {
      uoaSub,
      ...(orgRole === null ? { orgRole: null } : trimString(orgRole) ? { orgRole: trimString(orgRole) } : {}),
      ...optional([
        ['displayName', trimString(identity?.displayName) ?? trimString(row.name) ?? trimString(row.displayName)],
        ['email', trimString(identity?.email) ?? trimString(row.email)],
        ['status', trimString(row.status)],
        ['avatarImageUrl', trimString(row.avatarImageUrl) ?? trimString(identity?.avatarImageUrl)],
      ]),
    })
  }
  return members
}

export const parseTeamRosterMembers = (payload: unknown): TeamMemberRecord[] =>
  rowsAt(payload, 'data').flatMap((row) => {
    const identity = asRecord(row.identity)
    // Stable subjects are exact references. Trimming here would merge a malformed
    // authority response with another person's valid subject before target admission.
    const uoaSub = row.subject ?? row.userId
    if (typeof uoaSub !== 'string' || !uoaSub || uoaSub !== uoaSub.trim()) {
      throw new UoaRosterUnavailableError('The team roster returned an invalid subject reference')
    }
    return [{
      uoaSub,
      ...(row.orgRole === null ? { orgRole: null }
        : trimString(row.orgRole) ? { orgRole: trimString(row.orgRole) } : {}),
      ...optional([
        ['displayName', trimString(identity?.displayName) ?? trimString(row.displayName)],
        ['email', trimString(identity?.email) ?? trimString(row.email)],
        ['telephoneNumber', /^\+[1-9][0-9]{6,14}$/.test(trimString(identity?.telephoneNumber) ?? '')
          ? trimString(identity?.telephoneNumber) : undefined],
        ['teamRole', trimString(row.teamRole) ?? trimString(row.role)],
        ['status', trimString(row.status)],
        ['avatarImageUrl', trimString(row.avatarImageUrl) ?? trimString(identity?.avatarImageUrl)],
      ]),
    }]
  })

const acceptedSubjectOf = (row: Record<string, unknown>, normalizedStatus?: string): string | undefined => {
  const acceptedBy = asRecord(row.acceptedBy) ?? asRecord(row.accepted_by)
  return trimString(row.acceptedUserId)
    ?? trimString(row.acceptedUoaSub)
    ?? trimString(row.acceptedSub)
    ?? trimString(row.accepted_user_id)
    ?? trimString(row.accepted_uoa_sub)
    ?? trimString(row.acceptedByUserId)
    ?? trimString(row.acceptedBySubject)
    ?? trimString(acceptedBy?.subject)
    ?? trimString(acceptedBy?.userId)
    ?? trimString(acceptedBy?.id)
    ?? (normalizedStatus === 'accepted'
      ? (trimString(row.subject) ?? trimString(row.userId))
      : undefined)
}

export const parseUoaInvitations = (payload: unknown, key = 'data'): TeamInvitationRecord[] =>
  rowsAt(payload, key).flatMap((row) => {
    const inviteId = trimString(row.inviteId)
      ?? trimString(row.id)
      ?? trimString(row.invitationId)
      ?? trimString(row.invite_id)
    if (!inviteId) return []
    const team = asRecord(row.team)
    const teamId = trimString(team?.id)
    const normalizedStatus = trimString(row.status)?.toLowerCase()
    const acceptedUoaSub = acceptedSubjectOf(row, normalizedStatus)
    const status = normalizedStatus
      ?? (trimString(row.acceptedAt) && acceptedUoaSub ? 'accepted' : undefined)
    return [{
      inviteId,
      ...optional([
        ['email', trimString(row.email)],
        ['name', trimString(row.inviteName) ?? trimString(row.name)],
        ['teamRole', trimString(row.teamRole)],
        ['status', status],
        ['approvalStatus', trimString(row.approvalStatus)],
        ['invitedByName', trimString(row.invitedByName)],
        ['lastSentAt', trimString(row.lastSentAt)],
        ['expiresAt', trimString(row.expiresAt)],
        ['acceptedUoaSub', acceptedUoaSub],
        ['clientReference', trimString(row.clientReference)],
      ]),
      ...(teamId
        ? {
            team: {
              id: teamId,
              name: trimString(team?.name) ?? 'Unnamed team',
              ...optional([
                ['slug', trimString(team?.slug)],
                ['avatarImageUrl', trimString(team?.avatarImageUrl)],
              ]),
            },
          }
        : {}),
    }]
  })
