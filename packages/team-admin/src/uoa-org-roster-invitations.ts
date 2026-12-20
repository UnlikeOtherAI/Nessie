import type { CreateTeamInvitationsRequest, TeamInvitationRecord, TeamInviteResult } from '@nessie/schemas'

import {
  invitationRedirectUrl,
  orgPath,
  requireSettings,
  rosterRequest,
  teamPath,
  UoaRosterRejectedError,
  UoaRosterUnavailableError,
  type UoaRosterDeps,
  type UoaRosterTeam,
} from './uoa-org-request.js'
import {
  UoaInvitationAlreadyAcceptedError,
  UoaInvitationOrgConflictError,
  type TeamInvitationReview,
} from './uoa-org-roster.js'
import { parseUoaInvitations } from './uoa-roster-response.js'

const asRecord = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null

const text = (value: unknown): string | undefined =>
  typeof value === 'string' && value.trim() ? value.trim() : undefined

/**
 * The team roster gives the role but no invitation. For an unattended delivery
 * match UOA's team directory ordering (acceptedAt, then id), never creation
 * order or the continued existence of an older accepted invitation. The team
 * history is unpaged. Only the one subject's standing leaves this reader.
 */
export const latestAcceptedTeamInvitation = async (
  team: UoaRosterTeam, subject: string,
  history: (team: UoaRosterTeam) => Promise<unknown> = scope =>
    rosterRequest(requireSettings(), `${teamPath(scope)}/invitations`, { method: 'GET' }, {}),
): Promise<string | null> => {
  const payload = asRecord(await history(team))
  const invalid = () => new UoaRosterUnavailableError('The current team invitation could not be verified')
  if (!Array.isArray(payload?.data) || payload.meta || payload.next_cursor) throw invalid()
  let latest: { id: string; at: number } | undefined
  for (const item of payload.data) {
    const row = asRecord(item)
    if (!row || row.orgId !== team.externalOrgId || row.teamId !== team.externalTeamId) throw invalid()
    if (row.acceptedAt === null && row.acceptedUserId === null) continue
    if (typeof row.acceptedUserId !== 'string' || !row.acceptedUserId || typeof row.acceptedAt !== 'string'
      || typeof row.id !== 'string' || !row.id || row.acceptedUserId !== row.acceptedUserId.trim()) throw invalid()
    if (row.acceptedUserId !== subject) continue
    const at = Date.parse(row.acceptedAt)
    if (!Number.isFinite(at)) throw invalid()
    if (!latest || at > latest.at || (at === latest.at && row.id > latest.id)) latest = { id: row.id, at }
  }
  return latest?.id ?? null
}

/** Legacy backend bulk invite contract. New UI uses `createTeamInvitation`. */
export const createTeamInvitations = async (
  team: UoaRosterTeam,
  input: CreateTeamInvitationsRequest,
  deps: UoaRosterDeps = {},
): Promise<TeamInviteResult[]> => {
  const settings = requireSettings()
  const payload = await rosterRequest(
    settings,
    `${teamPath(team)}/invitations`,
    {
      method: 'POST',
      body: {
        // Same registered login address the single-invite path sends, so a
        // caller on this contract cannot mail an invitation with no way back.
        redirectUrl: invitationRedirectUrl(settings),
        invites: input.invites.map((invite) => ({
          email: invite.email,
          ...(invite.name ? { name: invite.name } : {}),
          ...(invite.teamRole ? { teamRole: invite.teamRole } : {}),
        })),
      },
    },
    deps,
  )
  const resultRows = asRecord(payload)?.results
  const rows: unknown[] = Array.isArray(resultRows) ? resultRows : []
  return rows.flatMap((value) => {
    const row = asRecord(value)
    if (!row) return []
    return [{
      ...(text(row.email) ? { email: text(row.email) } : {}),
      ...(text(row.status) ? { status: text(row.status) } : {}),
    }]
  })
}

export const resendTeamInvitation = async (
  team: UoaRosterTeam,
  inviteId: string,
  deps: UoaRosterDeps = {},
): Promise<void> => {
  const settings = requireSettings()
  await rosterRequest(
    settings,
    `${teamPath(team)}/invitations/${encodeURIComponent(inviteId)}/resend`,
    { method: 'POST', body: { redirectUrl: invitationRedirectUrl(settings) } },
    deps,
  )
}

export const revokeTeamInvitation = async (
  team: UoaRosterTeam,
  inviteId: string,
  deps: UoaRosterDeps = {},
): Promise<void> => {
  let payload: unknown
  try {
    payload = await rosterRequest(
      requireSettings(),
      `${teamPath(team)}/invitations/${encodeURIComponent(inviteId)}`,
      { method: 'DELETE' },
      deps,
    )
  } catch (error) {
    if (error instanceof UoaRosterRejectedError && error.statusCode === 409) {
      throw new UoaInvitationAlreadyAcceptedError()
    }
    throw error
  }
  if (payload === null) return
  if (asRecord(payload)?.ok !== true) {
    throw new UoaRosterUnavailableError('[uoa] the org API returned an unusable revoke result')
  }
}

export const acceptTeamInvitation = async (
  team: UoaRosterTeam,
  inviteId: string,
  uoaSub: string,
  deps: UoaRosterDeps = {},
): Promise<void> => {
  let payload: unknown
  try {
    payload = await rosterRequest(
      requireSettings(),
      `${teamPath(team)}/invitations/${encodeURIComponent(inviteId)}/accept`,
      { method: 'POST', body: { userId: uoaSub } },
      deps,
    )
  } catch (error) {
    if (error instanceof UoaRosterRejectedError && error.statusCode === 400 && error.upstreamCode === 'ORG_CONFLICT_ON_DOMAIN') {
      throw new UoaInvitationOrgConflictError()
    }
    throw error
  }
  const body = asRecord(payload)
  if (!body || body.ok !== true || body.orgId !== team.externalOrgId || body.teamId !== team.externalTeamId) {
    throw new UoaRosterUnavailableError('[uoa] the org API returned an unusable acceptance result')
  }
}

export const reviewTeamInvitation = async (
  team: UoaRosterTeam,
  inviteId: string,
  action: TeamInvitationReview,
  deps: UoaRosterDeps = {},
): Promise<void> => {
  await rosterRequest(
    requireSettings(),
    `${orgPath(team)}/invitations/${encodeURIComponent(inviteId)}/${action}`,
    { method: 'POST' },
    deps,
  )
}

const unwrapSingleInvitationCandidates = (payload: unknown): Record<string, unknown>[] | null => {
  const root = asRecord(payload)
  if (!root) return null
  if (Array.isArray(root.data)) {
    const rows = root.data.map(asRecord)
    return rows.every((row): row is Record<string, unknown> => row !== null) ? rows : null
  }
  const wrapped = asRecord(root.data) ?? asRecord(root.invitation)
  if (wrapped) {
    const inner = asRecord(wrapped.invitation)
    return [inner ?? wrapped]
  }
  return [root]
}

const readTeamInvitationFromHistory = async (
  team: UoaRosterTeam,
  inviteId: string,
  deps: UoaRosterDeps,
): Promise<TeamInvitationRecord | null> => {
  const payload = await rosterRequest(
    requireSettings(),
    `${teamPath(team)}/invitations`,
    { method: 'GET' },
    deps,
  )
  const envelope = asRecord(payload)
  const meta = asRecord(envelope?.meta)
  if (
    !Array.isArray(envelope?.data)
    || meta?.hasMore === true
    || Boolean(meta?.nextCursor)
    || Boolean(envelope?.next_cursor)
  ) {
    throw new UoaRosterUnavailableError('[uoa] the org API returned an unusable team invitation history')
  }
  return parseUoaInvitations(envelope).find((invitation) => invitation.inviteId === inviteId) ?? null
}

/**
 * One invitation by id, as UOA records it: whether it is pending, accepted
 * (and by which subject), declined, revoked, replaced or expired. A read of
 * the invitation's own team; with no subject assertion it is the domain's
 * backend read, which is what a person joining — who manages nothing — needs
 * for the supervised-invitation check (`supervised-invitations.ts`).
 *
 * A 200 response that cannot be parsed as the requested invitation throws
 * `UoaRosterUnavailableError` (fail closed) rather than returning null. A 404
 * falls back to UOA's complete unpaged team invitation history so a missing
 * single-item route or archived record cannot silently drop supervision.
 */
export const readTeamInvitation = async (
  team: UoaRosterTeam,
  inviteId: string,
  deps: UoaRosterDeps = {},
): Promise<TeamInvitationRecord | null> => {
  let payload: unknown
  try {
    payload = await rosterRequest(
      requireSettings(),
      `${teamPath(team)}/invitations/${encodeURIComponent(inviteId)}`,
      { method: 'GET' },
      deps,
    )
  } catch (error) {
    if (error instanceof UoaRosterRejectedError && error.statusCode === 404) {
      return readTeamInvitationFromHistory(team, inviteId, deps)
    }
    throw error
  }
  const candidates = unwrapSingleInvitationCandidates(payload)
  const invitation = candidates
    ? parseUoaInvitations({ data: candidates }).find((entry) => entry.inviteId === inviteId)
    : undefined
  if (!invitation) {
    throw new UoaRosterUnavailableError('[uoa] the org API returned an unusable team invitation record')
  }
  return invitation
}
