import { z } from 'zod'
import type { GuestProjectRef } from './project-guests.js'

/**
 * Team roster and invitation records, as Nessie serves them from the
 * UnlikeOtherAI (UOA) org API. Nothing here is persisted: every field is read
 * per request from UOA, which owns human identity, membership and invitations.
 *
 * Members are identified by their stable UOA subject — never a local user id
 * and never an email row — so a rename or an address change cannot re-point a
 * roster action at somebody else.
 */

export type TeamMemberRecord = {
  /** Stable UOA subject (`userId` in UOA's org payloads). */
  uoaSub: string
  /**
   * The local Nessie principal id **in this organization**, when this person
   * has ever signed in here. Resolved per request from the UOA subject and
   * never stored on the roster; absent for somebody UOA knows but Nessie has
   * not yet materialised.
   *
   * It is the join key that lets a surface line a person up with the Nessie
   * objects they own — the people-and-their-agents tree — without Nessie
   * holding a second copy of the roster. Never an identity claim about the
   * subject: it is scoped to this organization precisely because `User.uoaSub`
   * is globally unique.
   */
  userId?: string
  displayName?: string
  email?: string
  /** UOA discloses only a verified number opted into this exact team's roster. */
  telephoneNumber?: string
  /** Role inside this team (UOA team role). */
  teamRole?: string
  /** Role in the owning UOA organisation; explicit null means inactive, absent means unknown. */
  orgRole?: string | null
  /** UOA membership lifecycle: ACTIVE | DEACTIVATED | REMOVED. */
  status?: string
  avatarImageUrl?: string
}

/** The live UOA verdict for the actions a roster surface may offer. */
export type MemberRosterPermissions = {
  addMember: boolean
  changeMemberRole: boolean
  removeMember: boolean
  deactivateMember?: boolean
  reactivateMember?: boolean
  viewMemberEmail: boolean
  /** Only the live canonical owner may hand over ownership. Absent verdicts fail closed. */
  transferOwnership?: boolean
  searchMemberCandidates?: boolean
  /** UOA's live, assignable team-role vocabulary (never ownership). */
  teamRoleOptions?: string[]
  /** UOA's live, assignable organisation roles (never ownership). */
  orgRoleOptions?: string[]
}

/** A stateless UOA list response, retaining its keyset pagination contract. */
export type MemberRosterPage<T> = {
  items: T[]
  permissions: MemberRosterPermissions
}

/** An eligible, already-active organisation member for a team add. */
export type TeamMemberCandidate = {
  uoaSub: string
  displayName?: string
  email?: string
  avatarImageUrl?: string
  orgRole?: string | null
}

/** A team the current UOA caller may explicitly choose for an org invitation. */
export type MemberInvitationTarget = {
  id: string
  name: string
  slug?: string
  avatarImageUrl?: string
}

/** An editable team membership at organisation scope. */
export type MemberTeamAccess = {
  id: string
  name: string
  slug?: string
  avatarImageUrl?: string
  hasAccess: boolean
}

export type MemberTeamAccessResponse = {
  items: MemberTeamAccess[]
  permissions: { changeTeamAccess: boolean }
}

export type TeamInvitationRecord = {
  inviteId: string
  email?: string
  name?: string
  teamRole?: string
  /** pending | accepted | declined | replaced | expired. */
  status?: string
  /** not_required | pending | approved | denied. */
  approvalStatus?: string
  invitedByName?: string
  lastSentAt?: string
  expiresAt?: string
  team?: MemberInvitationTarget
  /**
   * Nessie's own: present, for the team's admins, when accepting it makes a
   * supervised member (docs/standards/member-supervision.md).
   */
  supervision?: { ageBand: string | null }
  /** UOA's: the subject who accepted it, on a read by id. */
  acceptedUoaSub?: string
  /** The inviting product's own reference, when it gave one (a project guest invitation). */
  clientReference?: string
  /** Nessie's own: the projects a guest invitation shares (docs/plans/2026-12-17-project-guests). */
  guest?: { projects: GuestProjectRef[] }
}

/** Per-email outcome of a bulk invite: invited | resent_existing | already_member | … */
export type TeamInviteResult = {
  email?: string
  status?: string
}

export type MemberInvitationPage = {
  items: TeamInvitationRecord[]
  permissions: Pick<MemberRosterPermissions, 'addMember'> & {
    viewPendingInvitations: boolean
  }
}

export type MemberInvitationTargetPage = {
  items: MemberInvitationTarget[]
  permissions: { createInvitation: boolean }
}

export type CreateTeamInvitationsRequest = {
  invites: { email: string; name?: string; teamRole?: string }[]
}

export type CreateTeamInvitationsResponse = {
  results: TeamInviteResult[]
}

/** The UOA user-mode invitation payload, kept in lockstep with its 120-character name limit. */
export const CreateMemberInvitationRequestSchema = z.object({
  email: z.string().trim().email().max(320),
  name: z.string().trim().min(1).max(120).optional(),
  teamRole: z.string().trim().min(1).max(100).optional(),
  clientReference: z.string().trim().min(1).max(200).optional(),
})

export type CreateMemberInvitationRequest = z.infer<typeof CreateMemberInvitationRequestSchema>
