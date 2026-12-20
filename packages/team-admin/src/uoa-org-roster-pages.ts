import type {
  CreateMemberInvitationRequest,
  MemberRosterPermissions,
  TeamMemberCandidate,
  TeamInvitationRecord,
  TeamMemberRecord,
} from '@nessie/schemas'

import {
  invitationRedirectUrl,
  requireSettings,
  rosterRequest,
  teamPath,
  UoaRosterUnavailableError,
  type UoaRosterDeps,
  type UoaRosterTeam,
} from './uoa-org-request.js'
import {
  adjustFilteredRosterMeta,
  keepRosterRow,
  parseTeamRosterMembers,
  parseUoaInvitations,
  parseUoaPaginationMeta,
  parseUoaRosterPermissions,
  type UoaRosterListQuery,
  type UoaRosterPage,
} from './uoa-org-roster.js'

const queryValues = (
  query: UoaRosterListQuery,
  keys: (keyof UoaRosterListQuery)[],
): Record<string, string> =>
  Object.fromEntries(keys.flatMap((key) => {
    const value = query[key]
    if (value === undefined) return []
    return [[key, String(value)]]
  }))

const asRecord = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null

const text = (value: unknown): string | undefined =>
  typeof value === 'string' && value.trim() ? value.trim() : undefined

/** A paged team roster from UOA; identity stays UOA-owned and live. */
export const listTeamMembers = async (
  team: UoaRosterTeam,
  query: UoaRosterListQuery = {},
  deps: UoaRosterDeps = {},
  requireCompletePage = false,
): Promise<UoaRosterPage<TeamMemberRecord, MemberRosterPermissions>> => {
  const payload = await rosterRequest(
    requireSettings(),
    `${teamPath(team)}/members`,
    { method: 'GET', query: { ...queryValues(query, ['status', 'limit', 'cursor', 'direction']),
      ...(query.subjectIds ? { subject_ids: [...new Set(query.subjectIds)].sort().join(',') } : {}) } },
    deps,
  )
  const items = parseTeamRosterMembers(payload)
  if (requireCompletePage) {
    const body = asRecord(payload), meta = asRecord(body?.meta)
    if (!Array.isArray(body?.data) || body.data.length !== items.length || typeof meta?.hasMore !== 'boolean'
      || (!meta.hasMore && (meta.nextCursor || body.next_cursor)))
      throw new UoaRosterUnavailableError('The complete team roster could not be verified')
  }
  const kept = items.filter((item) => keepRosterRow(item.teamRole, query))
  return {
    // A project guest is on the team's UOA roster but is not one of its members.
    items: kept,
    meta: adjustFilteredRosterMeta(parseUoaPaginationMeta(payload), items.length, kept.length),
    permissions: parseUoaRosterPermissions(payload),
  }
}

/** Bounded, exact-team search of active organisation members not already on it. */
export const findTeamMemberCandidates = async (
  team: UoaRosterTeam,
  query: Pick<UoaRosterListQuery, 'cursor' | 'direction' | 'limit'> & { q: string },
  deps: UoaRosterDeps = {},
): Promise<UoaRosterPage<TeamMemberCandidate, Pick<MemberRosterPermissions, 'addMember' | 'searchMemberCandidates'>>> => {
  const { q, ...page } = query
  const payload = await rosterRequest(
    requireSettings(),
    `${teamPath(team)}/members/candidates`,
    {
      method: 'GET',
      query: { q, ...queryValues(page, ['limit', 'cursor', 'direction']) },
    },
    deps,
  )
  const body = asRecord(payload)
  const rows = Array.isArray(body?.data) ? body.data : []
  const permissions = parseUoaRosterPermissions(payload)
  return {
    items: rows.flatMap((value) => {
      const row = asRecord(value)
      const identity = asRecord(row?.identity)
      const uoaSub = text(row?.subject) ?? text(row?.userId)
      if (!uoaSub) return []
      return [{
        uoaSub,
        ...(text(identity?.displayName) ? { displayName: text(identity?.displayName) } : {}),
        ...(text(identity?.email) ? { email: text(identity?.email) } : {}),
        ...(text(row?.avatarImageUrl) ?? text(identity?.avatarImageUrl)
          ? { avatarImageUrl: text(row?.avatarImageUrl) ?? text(identity?.avatarImageUrl) }
          : {}),
        ...(row?.orgRole === null ? { orgRole: null }
          : text(row?.orgRole) ? { orgRole: text(row?.orgRole) } : {}),
      }]
    }),
    meta: parseUoaPaginationMeta(payload),
    permissions: {
      addMember: permissions.addMember,
      searchMemberCandidates: permissions.searchMemberCandidates ?? false,
    },
  }
}

/** Add a selected UOA organisation member to this exact team. */
export const addTeamMember = async (
  team: UoaRosterTeam,
  input: { uoaSub: string; teamRole?: string },
  deps: UoaRosterDeps = {},
): Promise<void> => {
  await rosterRequest(
    requireSettings(),
    `${teamPath(team)}/members`,
    { method: 'POST', body: { userId: input.uoaSub, ...(input.teamRole ? { teamRole: input.teamRole } : {}) } },
    deps,
  )
}

/** UOA's actionable pending feed, distinct from its owner-only approval queue. */
export const listTeamInvitations = async (
  team: UoaRosterTeam,
  query: Pick<UoaRosterListQuery, 'cursor' | 'direction' | 'limit'> = {},
  deps: UoaRosterDeps = {},
): Promise<UoaRosterPage<TeamInvitationRecord, Pick<MemberRosterPermissions, 'addMember'> & { viewPendingInvitations: boolean }>> => {
  const payload = await rosterRequest(
    requireSettings(),
    `${teamPath(team)}/member-invitations`,
    { method: 'GET', query: queryValues(query, ['limit', 'cursor', 'direction']) },
    deps,
  )
  const permissions = asRecord(asRecord(payload)?.permissions)
  return {
    items: parseUoaInvitations(payload),
    meta: parseUoaPaginationMeta(payload),
    permissions: {
      addMember: permissions?.createInvitation === true,
      viewPendingInvitations: permissions?.viewPendingInvitations === true,
    },
  }
}

/**
 * Send one exact-team invitation in UOA's user-mode contract.
 *
 * `redirectUrl` is added here rather than accepted from the caller: it is not
 * the inviter's choice, it is this deployment's registered login address, and a
 * client-supplied value would be an open-redirect surface. Every scope — team
 * (`POST /api/v1/identity/team/invitations`) and organisation
 * (`POST /api/v1/identity/organization/member-invitations`) — reaches UOA through this one
 * function, so the invitee's way back cannot be present at one scope and
 * missing at the other.
 */
export const createTeamInvitation = async (
  team: UoaRosterTeam,
  input: CreateMemberInvitationRequest,
  deps: UoaRosterDeps = {},
): Promise<void> => {
  const settings = requireSettings()
  await rosterRequest(
    settings,
    `${teamPath(team)}/invitations`,
    { method: 'POST', body: { ...input, redirectUrl: invitationRedirectUrl(settings) } },
    deps,
  )
}
