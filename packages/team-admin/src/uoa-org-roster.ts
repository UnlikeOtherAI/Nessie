import type { PrismaClient } from '@prisma/client'
import type {
  MemberRosterPermissions,
  UoaSessionIdentity,
  TeamInvitationRecord,
  TeamMemberRecord,
} from '@nessie/schemas'
import type { PaginationMeta } from '@nessie/schemas'
import {
  createUoaSubjectAssertion,
  type UoaDelegatedIdentitySettings,
  type UoaSubjectAssertionIdentity,
  type UoaAssuranceResolver,
} from '@nessie/runtime'

import {
  invitationRedirectUrl,
  orgPath,
  requireSettings,
  rosterRequest,
  toRosterError,
  rosterSettings,
  teamPath,
  UoaRosterRejectedError,
  UoaRosterUnavailableError,
  type UoaRosterDeps,
  type UoaRosterTeam,
} from './uoa-org-request.js'

export {
  UoaRosterRejectedError,
  UoaRosterUnavailableError,
  type UoaRosterDeps,
  type UoaRosterTeam,
} from './uoa-org-request.js'

/**
 * Team rosters and invitations, read and written on UnlikeOtherAI's `/org/*`
 * API. UOA owns human identity, membership and invitations; Nessie stores none
 * of it, so every call here is a live relay and every record is display-only.
 *
 * Lives in `@nessie/team-admin` (re-exported by
 * `api/src/services/uoa-org-roster.ts`) because the personal assistant's
 * `people_search` answers "who is X" from the same roster the Members page
 * shows, and the worker cannot import `api/src/services/*`.
 *
 * **Signed subject mode.** Nessie never holds or forwards a spendable UOA
 * access token. Each interactive call instead carries a one-minute RS256
 * assertion of the current session's UOA subject and exact active org/team.
 * UOA verifies the assertion through Nessie's published config JWKS and
 * re-resolves the credential epoch and live membership before applying its
 * ordinary user-mode roles and audit attribution. A missing or mismatched UOA
 * session is an error, never a fallback to tenant-wide backend mode.
 *
 * The audience is derived from the configured base URL (`${authBaseUrl}/org`)
 * while UOA pins the canonical constant, so a deployment pointed at a
 * non-canonical UOA host fails closed with `401 INVALID_SUBJECT_TOKEN` rather
 * than silently downgrading — deliberate, but worth knowing when a staging
 * instance suddenly cannot read its own roster.
 *
 * Contract verified 2026-08-15 against https://authentication.unlikeotherai.com/llm
 * §4.6b/§4.7/§4.7a/§4.7b and the machine-readable `/api` endpoint list; the
 * assertion header verified live against §4.6c and `/api` on 2026-09-02, after
 * UOA deployed it (UnlikeOtherAuthenticator `42ece69`).
 */

/** The invitee already belongs to another UOA org on this product domain. */
export class UoaInvitationOrgConflictError extends Error {
  constructor() {
    super('[uoa] the invitee already belongs to another organisation on this domain')
    this.name = 'UoaInvitationOrgConflictError'
  }
}

/**
 * The invitation was already accepted, so there is nothing left to revoke — the
 * person is a member and removal is the operation that applies. Distinct from
 * `UoaRosterRejectedError` because "too late" is a different answer from "that
 * invitation does not exist", and the route says so.
 */
export class UoaInvitationAlreadyAcceptedError extends Error {
  constructor() {
    super('[uoa] this invitation has already been accepted')
    this.name = 'UoaInvitationAlreadyAcceptedError'
  }
}

/** The caller has no current UOA session for this team. */
export class UoaRosterIdentityError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'UoaRosterIdentityError'
  }
}

export type UoaRosterPrisma = Pick<PrismaClient, 'team'>

export type TeamMemberActivation = 'deactivate' | 'reactivate'

export type TeamInvitationReview = 'approve' | 'deny'

export type UoaRosterListQuery = {
  subjectIds?: readonly string[]
  cursor?: string
  direction?: 'forward' | 'backward'
  limit?: number
  status?: string
}

/** UOA's paging details stay at the relay boundary; the API writes them into its own envelope. */
export type UoaRosterPage<T, TPermissions> = {
  items: T[]
  meta: PaginationMeta
  permissions: TPermissions
}

/**
 * The caller's UOA session, which must be current and must belong to exactly
 * the organisation an org-scoped call is about. Anything else never reaches UOA.
 */
export const requireOrgSessionIdentity = (
  orgId: string,
  identity: UoaSessionIdentity | undefined,
): UoaSubjectAssertionIdentity => {
  if (!identity || identity.tokenVersion === null || identity.organizationId !== orgId) {
    throw new UoaRosterIdentityError(
      'A current UnlikeOtherAI session for this organisation is required.',
    )
  }
  return {
    organizationId: identity.organizationId,
    subject: identity.subject,
    teamId: identity.teamId,
    tokenVersion: identity.tokenVersion,
    assuranceCredentialId: identity.assuranceCredentialId,
  }
}

/** Exported for `uoa-org-members.ts`'s org-scoped subject assertion. */
export const delegatedSettings = (assuranceResolver?: UoaAssuranceResolver): UoaDelegatedIdentitySettings => {
  const settings = requireSettings()
  return {
    assuranceResolver,
    authBaseUrl: settings.baseUrl,
    clientSecret: settings.clientSecret,
    configUrl: settings.configUrl,
    kid: settings.kid,
    privateKeyPem: settings.privateKeyPem,
    sourceDomain: settings.domain,
  }
}

/**
 * Attach an assertion of the signed-in UOA user to a roster operation.
 *
 * The session must belong to the mapped UOA organisation. Its active team is
 * intentionally not a target constraint: a manager may select another team
 * they are entitled to administer, and UOA authorizes that exact target.
 */
export const withUoaRosterSubjectAssertion = async (
  team: UoaRosterTeam,
  identity: UoaSessionIdentity | undefined,
  deps: UoaRosterDeps = {},
): Promise<UoaRosterDeps> => {
  if (
    !identity
    || identity.tokenVersion === null
    || identity.organizationId !== team.externalOrgId
  ) {
    throw new UoaRosterIdentityError(
      'A current UnlikeOtherAI session for this organisation is required.',
    )
  }
  const settings = delegatedSettings(deps.assuranceResolver)
  return {
    ...deps,
    subjectAssertion: await createUoaSubjectAssertion(
      settings,
      {
        organizationId: identity.organizationId,
        subject: identity.subject,
        teamId: identity.teamId,
        tokenVersion: identity.tokenVersion,
        assuranceCredentialId: identity.assuranceCredentialId,
      },
      `${settings.authBaseUrl}/org`,
    ).catch(error => { throw toRosterError(error) }),
  }
}

/**
 * Resolve the UOA team behind the actor's own session team. A team with no
 * UOA mapping — or a deployment with no UOA at all — resolves to null, and the
 * caller answers 404: there is no local roster to fall back to.
 */
export const resolveUoaRosterTeam = async (
  prisma: UoaRosterPrisma,
  input: { organizationId: string; teamId: string | null | undefined },
): Promise<UoaRosterTeam | null> => {
  if (!input.teamId || !rosterSettings()) return null
  const team = await prisma.team.findFirst({
    where: { id: input.teamId, project: { organizationId: input.organizationId } },
    select: { externalOrgId: true, externalTeamId: true },
  })
  return team?.externalOrgId && team.externalTeamId
    ? { externalOrgId: team.externalOrgId, externalTeamId: team.externalTeamId }
    : null
}

const trimString = (value: unknown): string | undefined => {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed : undefined
}

const asRecord = (value: unknown): Record<string, unknown> | null =>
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
          teamRoleOptions: permissions.teamRoleOptions.flatMap((role) =>
            typeof role === 'string' && role.trim() ? [role.trim()] : []),
        }
      : {}),
    ...(Array.isArray(permissions?.orgRoleOptions)
      ? {
          orgRoleOptions: permissions.orgRoleOptions.flatMap((role) =>
            typeof role === 'string' && role.trim() && role.trim() !== 'owner' ? [role.trim()] : []),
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
    const uoaSub = trimString(row.subject) ?? trimString(row.userId)
    if (!uoaSub) return []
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

export const parseUoaInvitations = (payload: unknown, key = 'data'): TeamInvitationRecord[] =>
  rowsAt(payload, key).flatMap((row) => {
    const inviteId = trimString(row.inviteId) ?? trimString(row.id)
    if (!inviteId) return []
    const team = asRecord(row.team)
    const teamId = trimString(team?.id)
    return [{
      inviteId,
      ...optional([
        ['email', trimString(row.email)],
        ['name', trimString(row.inviteName) ?? trimString(row.name)],
        ['teamRole', trimString(row.teamRole)],
        ['status', trimString(row.status)],
        ['approvalStatus', trimString(row.approvalStatus)],
        ['invitedByName', trimString(row.invitedByName)],
        ['lastSentAt', trimString(row.lastSentAt)],
        ['expiresAt', trimString(row.expiresAt)],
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

/** Change a member's role inside this team (UOA team role). */
export const updateTeamMemberRole = async (
  team: UoaRosterTeam,
  uoaSub: string,
  teamRole: string,
  deps: UoaRosterDeps = {},
): Promise<void> => {
  await rosterRequest(
    requireSettings(),
    `${teamPath(team)}/members/${encodeURIComponent(uoaSub)}`,
    { method: 'PUT', body: { teamRole } },
    deps,
  )
}

/** Remove a member from this team. UOA soft-removes and revokes their team sessions. */
export const removeTeamMember = async (
  team: UoaRosterTeam,
  uoaSub: string,
  deps: UoaRosterDeps = {},
): Promise<void> => {
  await rosterRequest(
    requireSettings(),
    `${teamPath(team)}/members/${encodeURIComponent(uoaSub)}`,
    { method: 'DELETE' },
    deps,
  )
}

/**
 * Suspend or restore a member across the whole UOA organisation. This is
 * organisation-level on purpose: UOA's deactivation is what revokes sessions,
 * and it refuses to deactivate an owner.
 */
export const setTeamMemberActivation = async (
  team: Pick<UoaRosterTeam, 'externalOrgId'>,
  uoaSub: string,
  action: TeamMemberActivation,
  deps: UoaRosterDeps = {},
): Promise<void> => {
  await rosterRequest(
    requireSettings(),
    `${orgPath(team)}/members/${encodeURIComponent(uoaSub)}/${action}`,
    { method: 'POST' },
    deps,
  )
}

/**
 * Send invitations. Acceptance is hosted by UOA — Nessie never mints, stores or
 * renders an invitation token.
 */
/**
 * Resend a pending invitation email; UOA refreshes its 30-day expiry.
 *
 * The resent mail is a *new* mail and invalidates the earlier link, so it has
 * to carry `redirectUrl` for the same reason the original does — otherwise a
 * resend would quietly downgrade an invitation that had a way back into one
 * that does not. Both scopes resend through here.
 */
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

/** Withdraw a pending invitation; an accepted invitation remains a distinct action. */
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

  // An empty 200 is still a success; only a body that contradicts one is not.
  if (payload === null) return
  const body = asRecord(payload)
  if (!body || body.ok !== true) {
    throw new UoaRosterUnavailableError('[uoa] the org API returned an unusable revoke result')
  }
}

/**
 * Accept one invitation for the authenticated UOA subject. This backend-mode
 * relay carries no spendable user token; UOA proves the invitation belongs to
 * `uoaSub` and applies its organisation-domain rules.
 */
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
    if (
      error instanceof UoaRosterRejectedError
      && error.statusCode === 400
      && error.upstreamCode === 'ORG_CONFLICT_ON_DOMAIN'
    ) {
      throw new UoaInvitationOrgConflictError()
    }
    throw error
  }

  const body = asRecord(payload)
  if (
    !body
    || body.ok !== true
    || body.orgId !== team.externalOrgId
    || body.teamId !== team.externalTeamId
  ) {
    throw new UoaRosterUnavailableError('[uoa] the org API returned an unusable acceptance result')
  }
}

/**
 * Approve or deny an invitation a plain member raised while the organisation
 * requires admin approval. Deny is UOA's review verb for an invitation that was
 * never sent; `revokeTeamInvitation` withdraws one that was.
 */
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
